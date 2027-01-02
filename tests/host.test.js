import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const host = await import('../src/host.js').catch(() => null);
const runtime = await import('../src/runtime.js');

test('single direct model stream has no tools or history and rejects reasoning/tool/incomplete streams', async () => {
  assert.ok(host, 'Host adapter not implemented');
  for (const kind of ['normal', 'reasoning', 'tool', 'incomplete', 'overlong']) {
    let calls = 0;
    const llm = { prepareCall: async (config, signal, configure) => {
      assert.equal(config.provider, 'deepseek-official');
      assert.equal(config.maxTokens, 256);
      assert.equal(signal.aborted, false);
      const resolved = configure?.(config, { provider: config.provider, id: config.model, reasoning: { efforts: [{ id: 'off' }] } }) ?? config;
      return { config: resolved, stream: async function* (options) {
        calls++;
        assert.equal(options.tools, undefined);
        assert.equal(options.messages.length, 1);
        if (kind === 'reasoning') yield { type: 'reasoning-delta', text: 'hidden' };
        if (kind === 'tool') yield { type: 'tool-call-delta', name: 'exec' };
        yield { type: 'text-delta', text: kind === 'overlong' ? 'a'.repeat(2049) : '["检查测试"]' };
        yield { type: 'usage', usage: { inputTokens: 4, outputTokens: 7, cacheReadTokens: 3 } };
        if (kind !== 'incomplete') yield { type: 'finish', reason: { kind: 'stop' } };
      } };
    } };
    const out = await host.createGenerator(llm)({ provider: 'deepseek-official', model: 'deepseek-flash', maxTokens: 256,
      signal: new AbortController().signal, messages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'data' }] });
    assert.equal(calls, 1);
    assert.equal(out.complete, kind === 'normal', kind);
    if (kind === 'normal') assert.deepEqual(out.usage, { inputTokens: 7, outputTokens: 7 });
  }
});

test('generator prepares the exact non-allowlisted DSH route with reasoning off', async () => {
  assert.ok(host, 'Host adapter not implemented');
  let prepared;
  let streamed;
  let requestStarts = 0;
  const llm = { prepareCall: async (config, signal, configure) => {
    prepared = config;
    const resolved = configure(config, { provider: 'custom-provider', id: 'model-a', reasoning: { efforts: [{ id: 'off' }] } });
    return { config: resolved, stream: async function* (options) {
      streamed = options;
      yield { type: 'text-delta', text: '["继续按当前模型核对结果"]' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    } };
  } };
  const route = { provider: 'custom-provider', model: 'model-a' };
  const out = await host.createGenerator(llm)({ ...route, maxTokens: 256,
    signal: new AbortController().signal, onRequestStart: () => { requestStarts++; },
    messages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'data' }] });
  assert.deepEqual(prepared, { ...route, maxTokens: 256 });
  assert.equal(out.complete, true);
  assert.equal(streamed.provider, route.provider);
  assert.equal(streamed.model, route.model);
  assert.equal(streamed.reasoningEffort, 'off');
  assert.equal(streamed.maxTokens, 256);
  assert.equal(streamed.tools, undefined);
  assert.equal(requestStarts, 1);
});

test('generator does not stream when off capability or resolved route identity is missing', async () => {
  for (const kind of ['off', 'provider-info', 'model-info', 'provider-config', 'model-config']) {
    let streams = 0;
    let requestStarts = 0;
    const route = { provider: 'deepseek-official', model: 'deepseek-flash' };
    const llm = { prepareCall: async (config, signal, configure) => {
      const info = {
        provider: kind === 'provider-info' ? 'other-provider' : route.provider,
        id: kind === 'model-info' ? 'other-model' : route.model,
        ...(kind === 'off' ? {} : { reasoning: { efforts: [{ id: 'off' }] } }),
      };
      const resolved = configure(config, info);
      const prepared = { ...resolved,
        ...(kind === 'provider-config' ? { provider: 'other-provider' } : {}),
        ...(kind === 'model-config' ? { model: 'other-model' } : {}),
      };
      return { config: prepared, stream: async function* () { streams++; yield { type: 'finish', reason: { kind: 'stop' } }; } };
    } };
    const generate = host.createGenerator(llm);
    await assert.rejects(() => generate({ ...route, maxTokens: 256, signal: new AbortController().signal,
      onRequestStart: () => { requestStarts++; },
      messages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'data' }] }), kind);
    assert.equal(streams, 0, kind);
    assert.equal(requestStarts, 0, kind);
  }
});

test('host route guard refuses malformed routes before even preparing a call', async () => {
  assert.ok(host, 'Host adapter not implemented');
  let called = 0;
  const generate = host.createGenerator({ prepareCall() { called++; throw Error('must not run'); } });
  for (const route of [
    { provider: ' ', model: 'model-a' }, { provider: '', model: 'model-a' }, { provider: 4, model: 'model-a' },
    { provider: 'custom-provider', model: ' ' }, { provider: 'custom-provider', model: '' }, { provider: 'custom-provider', model: 4 },
  ]) {
    await assert.rejects(() => generate({ ...route, signal: new AbortController().signal }));
  }
  assert.equal(called, 0);
});

test('Host does not expose a config field for the retired daily limit or enabled flag', () => {
  const field = Object.fromEntries(['step', 'min', 'max', 'default', 'volatile', 'description'].map(name => [name, () => field]));
  const Schema = { object: shape => shape, number: () => field };
  assert.deepEqual(host.createHostPlugin({ Schema }).Config, {});
});

test('corrupt local diagnostics can be isolated without failing Host activation', () => {
  const spec = host.createBudgetDomainSpec({ parse: value => value });
  assert.equal(spec.invalidRecords, 'backup-and-skip');
  assert.equal(spec.version, 1);
});

test('unavailable diagnostic storage does not prevent Host activation or safe summary', async () => {
  const instances = [], registrations = [], effects = [];
  class Remote {
    constructor(owner, service) { this.ctx = owner; this.service = service; instances.push(this); }
  }
  const ownerAbort = new AbortController();
  const ctx = {
    invocation: { peer: { principal: { kind: 'owner' }, signal: ownerAbort.signal }, signal: ownerAbort.signal },
    storageDomain: { open: async () => { throw Error('private storage path'); } },
    llm: { prepareCall: async () => { throw Error('must not call the model'); } },
    sessions: { get: () => undefined },
    effect: effect => effects.push(effect),
    typert: { register: value => registrations.push(value) },
    on: () => {},
  };
  const Schema = { object: shape => shape };
  const z = { custom: check => ({ check }) };
  const plugin = host.createHostPlugin({ TypertRemoteService: Remote, Schema, z });
  await plugin.apply(ctx, {});
  assert.equal(registrations.length, 1);
  assert.equal(instances.length, 1);
  assert.equal(instances[0].service, 'nextPrompt');
  assert.equal(instances[0].summary().available, false);
  assert.equal(instances[0].summary().windowDays, 30);
  await effects[0]()();
  ownerAbort.abort();
});

async function setupRemote() {
  const effects = [], listeners = new Map();
  const signal = new AbortController().signal;
  let service, ledger, session = { id: 'session-diagnostics' };
  const owner = { principal: { kind: 'owner' }, signal };
  class Remote { constructor(ctx) { this.ctx = ctx; service = this; } }
  const ctx = {
    invocation: { peer: owner, signal },
    storageDomain: { open: async () => ({
      table: () => ({ get: () => ledger, async update(_key, write) { ledger = write(ledger); } }),
      close: async () => {},
    }) },
    llm: { prepareCall() { assert.fail('skip may not prepare a model call'); } },
    sessions: { get: id => id === session?.id ? session : undefined },
    effect: effect => effects.push(effect()),
    typert: { register() {} },
    on: (name, callback) => listeners.set(name, callback),
  };
  await host.createHostPlugin({ TypertRemoteService: Remote,
    Schema: { object: fields => fields }, z: { custom: check => ({ check }) } }).apply(ctx);
  return { ctx, owner, signal, service, listeners, session,
    setSession: value => { session = value; }, dispose: () => effects[0](), getLedger: () => ledger };
}

test('skip and summary require a live owner invocation', async () => {
  const s = await setupRemote();
  try {
    for (const invocation of [undefined, { peer: { ...s.owner, principal: { kind: 'member' } }, signal: s.signal },
      { peer: { ...s.owner, signal: AbortSignal.abort() }, signal: s.signal },
      { peer: s.owner, signal: AbortSignal.abort() }]) {
      s.ctx.invocation = invocation;
      assert.throws(() => s.service.skip({}), /access denied/);
      assert.throws(() => s.service.summary(), /access denied/);
    }
  } finally { await s.dispose(); }
});

test('only the current owner binding can settle an offer as skipped, and summary is aggregate only', async () => {
  const s = await setupRemote();
  const identity = { sessionId: s.session.id, composerId: '5b1a9ff0-f1d9-4a63-bdfb-6c4707ce07aa' };
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '检查这个改动' }] } },
    { seq: 3, type: 'assistant/message', data: { turn: 1, message: { role: 'assistant',
      source: { kind: 'model', provider: 'test-provider', model: 'test-model' }, content: [{ type: 'text', text: '已经检查完' }] } } },
    { seq: 4, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ];
  const stream = s.service.follow(identity, s.signal);
  try {
    assert.equal((await stream.next()).value.type, 'ready');
    for (const event of events) s.listeners.get('session/event')(s.session, event);
    assert.equal((await stream.next()).value.type, 'clear');
    const offer = (await stream.next()).value;
    assert.equal(offer.type, 'offer');
    const request = { ...identity, nonce: offer.nonce, endSeq: offer.endSeq, draftRev: 7, reason: 'composer_unavailable' };
    s.setSession({ id: s.session.id });
    assert.deepEqual(s.service.skip(request), { status: 'skipped' });
    s.setSession(s.session);
    s.ctx.invocation = { peer: { ...s.owner }, signal: s.signal };
    assert.deepEqual(s.service.skip(request), { status: 'skipped' });
    s.ctx.invocation = { peer: s.owner, signal: s.signal };
    assert.deepEqual(s.service.skip({ ...request, reason: 'ineligible_turn' }), { status: 'skipped' });
    assert.deepEqual(s.service.skip(request), { status: 'ok' });
    assert.deepEqual(s.service.skip(request), { status: 'skipped' });
    assert.deepEqual(s.service.summary(), {
      windowDays: 30, available: true, dispatched: 0, shown: 0, accepted: 0, dismissed: 0, expired: 0,
      skipped: { ineligible_turn: 0, composer_unavailable: 1, route_or_reasoning_unsupported: 0,
        generation_empty_or_failed: 0, concurrency_busy: 0, offer_expired: 0 },
    });
  } finally {
    await stream.return();
    await s.dispose();
  }
  const persisted = JSON.stringify(s.getLedger());
  assert.doesNotMatch(persisted, /检查|session-diagnostics|5b1a9ff0|test-provider|test-model|draftRev|nonce/);
});

test('host dependency anchor falls back to the Desktop Host installation argument', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-next-prompt-anchor-'));
  const anchor = join(root, 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
  try {
    await writeFile(join(root, 'package.json'), '{}', 'utf8');
    await mkdir(join(root, 'node_modules', '@deepseek-ai', 'dsh'), { recursive: true });
    await writeFile(anchor, '{}', 'utf8');
    assert.equal(runtime.resolveHostPackageAnchor({}, ['electron', 'desktop-host', root]), anchor);
    assert.equal(runtime.resolveHostPackageAnchor({ DSH_INSTALL_DIR: root }, ['electron', 'desktop-host', 'ignored']), join(root, 'package.json'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
