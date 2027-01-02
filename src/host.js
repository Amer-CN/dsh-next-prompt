import { createEngine } from './engine.js';
import { COMPOSER_SKIP, createFrameQueue, hostContribution, normalizeEvent, SERVICE } from './transport.js';
import { validateBudget } from './budget.js';
import { loadCore } from './wasm.js';

const number = n => Number.isSafeInteger(n) && n >= 0;
export const routeAllowed = (provider, model) => typeof provider === 'string' && provider.trim().length > 0
  && typeof model === 'string' && model.trim().length > 0;
export function createBudgetDomainSpec(budgetSchema) {
  return { name: 'next_prompt_budget', version: 1, layout: 'single', invalidRecords: 'backup-and-skip',
    tables: { usage: { valueSchema: budgetSchema } } };
}

/** Direct one-shot LLM call: independent of Agent retries, tools and session history. */
export function createGenerator(llm) {
  const unsupported = () => Object.assign(Error('Unsupported prediction route'), {
    code: 'route_or_reasoning_unsupported',
  });
  return async ({ provider, model, messages, maxTokens, signal, onRequestStart }) => {
    if (!routeAllowed(provider, model) || maxTokens !== 256) throw unsupported();
    signal.throwIfAborted();
    let text = '', terminal = false, complete = false, usage;
    const call = await llm.prepareCall({ provider, model, maxTokens: 256 }, signal, (controls, info) => {
      const off = info?.provider === provider && info?.id === model
        ? info.reasoning?.efforts?.find(entry => entry.id === 'off')?.id : undefined;
       if (off === undefined) throw unsupported();
      return { ...controls, reasoningEffort: off, maxTokens: 256 };
    });
    if (call.config.provider !== provider || call.config.model !== model || call.config.reasoningEffort !== 'off'
      || !number(call.config.maxTokens) || call.config.maxTokens === 0 || call.config.maxTokens > 256) throw unsupported();
    const stream = call.stream({ ...call.config, signal,
      system: messages[0].content, messages: [{ role: 'user', content: [{ type: 'text', text: messages[1].content }] }] });
    onRequestStart?.();
    for await (const chunk of stream) {
      signal.throwIfAborted();
      if (terminal) return { complete: false, usage };
      switch (chunk.type) {
        case 'text-delta':
          if (typeof chunk.text !== 'string' || Buffer.byteLength(text) + Buffer.byteLength(chunk.text) > 2048) return { complete: false, usage };
          text += chunk.text;
          break;
        case 'usage': {
          const u = chunk.usage;
          const billedInput = u?.inputTokens + (u?.cacheReadTokens ?? 0) + (u?.cacheWriteTokens ?? 0);
          if (number(billedInput) && number(u?.outputTokens)) usage = { inputTokens: billedInput, outputTokens: u.outputTokens };
          break;
        }
        case 'finish': terminal = true; complete = chunk.reason?.kind === 'stop'; break;
        case 'block-start': if (chunk.blockType !== 'text') return { complete: false, usage }; break;
        case 'block-end': if (chunk.block?.type !== 'text') return { complete: false, usage }; break;
        default: return { complete: false, usage };
      }
    }
    return { complete: terminal && complete, text, usage };
  };
}

/** Create the Host face with identities supplied by the installed DSH runtime. */
export function createHostPlugin({ TypertRemoteService, Schema, z, gate }) {
  const Config = Schema.object({});
  return { Config, inject: ['typert', 'sessions', 'llm', 'storageDomain'],
    async apply(ctx, config) {
      const lifetime = new AbortController();
      const streams = new Set();
      const bindings = new Set();
      let engine;
      const core = await loadCore();
      const budgetSchema = z.custom(value => { try { validateBudget(value); return true; } catch { return false; } });
      let domain, table;
      try {
        domain = await ctx.storageDomain.open(createBudgetDomainSpec(budgetSchema));
        table = domain.table('usage');
      } catch {
        try { await domain?.close(); } catch {}
        domain = undefined;
        table = undefined;
      }
      ctx.effect(() => async () => {
        lifetime.abort();
        for (const queue of streams) queue.close();
        await engine?.dispose();
        await domain?.close();
      });
      const store = table
        ? { read: async () => table.get('ledger'), write: value => table.update('ledger', () => validateBudget(value)) }
        : { read: async () => { throw Error('Diagnostics storage unavailable'); },
          write: async () => { throw Error('Diagnostics storage unavailable'); } };
      engine = await createEngine({ core, gate, generate: createGenerator(ctx.llm),
        store });
      const requireOwner = instance => {
        const invocation = instance.ctx.invocation;
        if (!invocation || invocation.peer.principal.kind !== 'owner' || invocation.peer.signal.aborted
          || invocation.signal.aborted || lifetime.signal.aborted) throw Error('Prediction access denied');
        return invocation;
      };
      const bindingFor = (invocation, request) => [...bindings].find(binding => binding.peer === invocation.peer
        && binding.composerId === request.composerId && binding.session.id === request.sessionId
        && ctx.sessions.get(request.sessionId) === binding.session && !binding.signal.aborted);
      class NextPrompt extends TypertRemoteService {
        constructor(owner) { super(owner, SERVICE); }
        async *follow(request, signal) {
          const invocation = requireOwner(this);
          const session = ctx.sessions.get(request.sessionId);
          if (!session) return;
          const combined = AbortSignal.any([signal, invocation.peer.signal, lifetime.signal]);
          let detach;
          const binding = { session, peer: invocation.peer, composerId: request.composerId, signal: combined };
          const queue = createFrameQueue(combined, () => { detach?.(); bindings.delete(binding); streams.delete(queue); });
          detach = engine.attach(session.id, invocation.peer, request.composerId, queue.send, combined);
          if (!detach) { queue.close(); return; }
          bindings.add(binding);
          streams.add(queue);
          queue.send({ type: 'ready' });
          try { yield* queue.iterate(); } finally { queue.close(); }
        }
        async start(request, signal) {
          const invocation = requireOwner(this);
          const binding = bindingFor(invocation, request);
          if (!binding) return { status: 'skipped' };
          const combined = AbortSignal.any([signal, binding.signal]);
          return engine.start(request.sessionId, invocation.peer, request, combined,
            () => bindingFor(invocation, request) === binding);
        }
        invalidate(request) {
          const invocation = requireOwner(this);
          engine.invalidate(request.sessionId, invocation.peer, request);
          return { status: 'ok' };
        }
        async metric(request) {
          const invocation = requireOwner(this);
          await engine.metric(request.sessionId, invocation.peer, request, request.event);
          return { status: 'ok' };
        }
        skip(request) {
          const invocation = requireOwner(this);
          if (request?.reason !== COMPOSER_SKIP || !bindingFor(invocation, request)) return { status: 'skipped' };
          const recorded = engine.skip(request.sessionId, invocation.peer, request, request.reason);
          return { status: recorded ? 'ok' : 'skipped' };
        }
        summary() {
          requireOwner(this);
          return engine.stats();
        }
      }
      new NextPrompt(ctx);
      ctx.typert.register(hostContribution);
      ctx.on('session/event', (session, event) => {
        if (!engine.hasView(session.id)) return;
        if (![...bindings].some(binding => binding.session === session && !binding.signal.aborted)) return;
        const normalized = normalizeEvent(event);
        if (normalized) engine.observe(session.id, normalized);
      });
      ctx.on('session/disposed', session => {
        for (const binding of bindings) if (binding.session === session) engine.reset(session.id);
      });
    },
  };
}
