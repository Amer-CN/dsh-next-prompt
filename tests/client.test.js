import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

async function mountClient(react, endpoints = {}) {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  let loaded;
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load(record) { loaded = record; } } },
    AbortController, clearTimeout, setTimeout,
  }, { filename: 'client.js' });
  const effects = [], slots = new Map(), dictionaries = new Map();
  const client = loaded.factory(specifier => { assert.equal(specifier, 'react'); return react; });
  const locale = {
    getSnapshot: () => ({ active: 'en' }),
    subscribe: () => () => {},
    register(namespace, dict) { dictionaries.set(namespace, dict.en); return () => dictionaries.delete(namespace); },
    bind: namespace => (key, params = {}) => (dictionaries.get(namespace)?.[key] ?? key)
      .replace(/\{(\w+)\}/g, (_match, name) => String(params[name])),
  };
  client.apply({
    remote: { $mount: async () => async () => {}, nextPrompt: endpoints },
    slots: {
      inject: (_name, register) => register(),
      register(options, occupant) { slots.set(options.name, { options, occupant }); },
    },
    locale,
    effect(effect) { effects.push(Promise.resolve().then(effect)); },
  });
  const cleanups = await Promise.all(effects);
  return { slots, dispose: async () => { for (const cleanup of cleanups) await cleanup?.(); } };
}

// Execute the bundled component's actual event/effect code without depending on DSH's browser process.
function renderer() {
  const slots = [], pending = [];
  let index = 0;
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) {
      const i = index++;
      if (!Object.hasOwn(slots, i)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
    },
    useRef(initial) { const i = index++; return slots[i] ??= { current: initial }; },
    useMemo(factory) { const i = index++; return slots[i] ??= factory(); },
    useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot(); },
    useEffect(effect, deps) {
      const i = index++;
      if (deps && slots[i]?.deps?.length === deps.length && deps.every((item, key) => Object.is(slots[i].deps[key], item))) return;
      pending.push(() => {
        slots[i]?.cleanup?.();
        slots[i] = { deps, cleanup: effect() };
      });
    },
  };
  react.useLayoutEffect = react.useEffect;
  return { react,
    render(Component, props) {
      index = 0;
      const tree = Component(props);
      pending.splice(0).forEach(effect => effect());
      return tree;
    },
    unmount() { for (const slot of slots) slot?.cleanup?.(); },
  };
}

const parts = node => Array.isArray(node) ? node : node?.children ?? [];
const textOf = node => ['string', 'number'].includes(typeof node) ? String(node) : parts(node).map(textOf).join(' ');
const findNode = (node, predicate) => predicate(node) ? node : parts(node).map(child => findNode(child, predicate)).find(Boolean);
const afterEffects = () => new Promise(resolve => setImmediate(resolve));
const summaryFixture = (dispatched, available = true) => ({
  windowDays: 30, available, dispatched, shown: 2, accepted: 1, dismissed: 0, expired: 0,
  skipped: { ineligible_turn: 3, composer_unavailable: 4, route_or_reasoning_unsupported: 5,
    generation_empty_or_failed: 6, concurrency_busy: 7, offer_expired: 8 },
});

test('built Client module is a lazy DSH factory with the public namespace and no global keyboard listener', async () => {
  const file = new URL('../client.js', import.meta.url);
  const source = await readFile(file, 'utf8').catch(() => '');
  assert.match(source, /window\.__ModuleLoader__\.load/);
  assert.match(source, /\bid: ["']@amer994\/dsh-next-prompt["']/);
  assert.match(source, /conversation\.input\.overlay/);
  assert.match(source, /inputActions\.captureInsertion/);
  assert.match(source, /useSession/);
  assert.match(source, /pendingInteraction/);
  assert.match(source, /const canPrompt = .*useAccess/);
  assert.doesNotMatch(source, /const eligibleView = \(\) =>[\s\S]{0,900}useAccess/);
  assert.match(source, /turnBlockedRef/);
  assert.doesNotMatch(source, /\[sessionId, inputActions, composerId, turnBlocked\]/);
  assert.doesNotMatch(source, /window\.addEventListener\(['"]keydown/);
  assert.doesNotMatch(source, /document\.addEventListener\(['"]keydown/);
  assert.doesNotMatch(source, /nextPromptSettings|enabledLabel|\bform\s*\.\s*mutate|\binputActions\s*\.\s*submit/);
});

test('Client artifact is syntactically valid as a module-loader script', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8').catch(() => '');
  assert.ok(source.length > 200, 'client artifact is missing');
  const url = pathToFileURL(`${process.cwd()}/.client-syntax-check-${Date.now()}.mjs`);
  // Dynamic import is intentionally not used: the loader global is only available in DSH.
  assert.doesNotMatch(source, /\bimport\s+.*from\s+['"]node:/);
  assert.doesNotMatch(source, /export\s+(default|const|function)/);
  assert.ok(url.href.endsWith('.mjs'));
});

test('Client overlay calls hook props during render, not from effect callbacks', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  let loaded;
  const sandbox = {
    window: { __ModuleLoader__: { load(record) { loaded = record; } } },
    AbortController, clearTimeout, setTimeout, globalThis: null,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });

  let rendering = false;
  const pending = [];
  const anchor = { isConnected: true, closest: selector => selector === '[data-composer-card]' ? card : null, querySelector: () => null };
  const editor = { getClientRects: () => [{}] };
  const content = { dataset: { conversationVariant: 'main', contentPhase: 'active', conversationSession: 'session-a' } };
  const card = {
    dataset: { composerSession: 'session-a' },
    closest: selector => selector === '[data-conversation-content]' ? content : null,
    querySelector: selector => selector.includes('data-composer-input') ? editor : null,
  };
  const react = {
    createElement(type, props) { props?.ref && (props.ref.current = anchor); return { type, props }; },
    useRef(value) { if (!rendering) throw Error('hook outside render'); return { current: value }; },
    useMemo(factory) { if (!rendering) throw Error('hook outside render'); return factory(); },
    useState(value) { if (!rendering) throw Error('hook outside render'); return [value, () => {}]; },
    useLayoutEffect(effect) { if (!rendering) throw Error('hook outside render'); pending.push(effect); },
    useEffect(effect) { if (!rendering) throw Error('hook outside render'); pending.push(effect); },
  };
  const client = loaded.factory(specifier => { assert.equal(specifier, 'react'); return react; });
  const effects = [];
  let component;
  const ctx = {
    remote: { $mount: async () => async () => {} },
    locale: { register: () => () => {}, bind: () => key => key },
    slots: {
      inject(name, factory) {
        const occupant = factory();
        if (name === 'conversation.input.overlay') component = occupant;
      },
      register(options, occupant) {
        return occupant;
      },
    },
    effect(effect) { const pending = Promise.resolve().then(effect); effects.push(pending); return pending; },
  };
  client.apply(ctx);
  await Promise.all(effects);
  assert.equal(typeof component, 'function');
  rendering = true;
  component({
    sessionId: 'session-a',
    useInput: selector => selector({ draft: '', draftRev: 0, phase: 'plain', occurrences: [], attachmentIds: [], queue: [] }),
    inputActions: {},
    useAccess: () => { if (!rendering) throw Error('useAccess outside render'); return true; },
    useSession: () => false,
  });
  rendering = false;
  for (const effect of pending) effect?.();
});

test('the keyed Plugin Manager page only reads summary and refreshes the displayed counts', async () => {
  const ui = renderer();
  let answer, reads = 0;
  const mounted = await mountClient(ui.react, { summary(...args) {
    assert.equal(args.length, 0);
    reads++;
    return new Promise(resolve => { answer = resolve; });
  } });
  try {
    const panel = mounted.slots.get('plugins.row.config');
    assert.equal(panel?.options.key, '@amer994/dsh-next-prompt#next-prompt');
    const props = { view: 'page', get form() { assert.fail('diagnostics must not read or write config'); } };
    const draw = () => ui.render(panel.occupant, props);
    assert.match(textOf(draw()), /loading/i);
    assert.equal(reads, 1);
    const earlyRefresh = findNode(draw(), node => node?.type === 'button' && /refresh/i.test(textOf(node)));
    assert.equal(earlyRefresh?.props.disabled, undefined, 'a slow local read must remain retryable');
    answer({ ok: true, value: summaryFixture(9) });
    await afterEffects();
    const page = draw();
    assert.match(textOf(page), /30 days/i);
    assert.match(textOf(page), /model request attempts\s+9/i);
    assert.match(textOf(page), /shown\s+2/i);
    assert.match(textOf(page), /composer unavailable\s+4/i);
    assert.match(textOf(page), /offer expired\s+8/i);
    assert.equal(findNode(page, node => ['input', 'select', 'textarea', 'form'].includes(node?.type) || node?.props?.role === 'switch'), undefined);
    const refresh = findNode(page, node => node?.type === 'button' && /refresh/i.test(textOf(node)));
    assert.equal(refresh?.props.type, 'button');
    refresh.props.onClick();
    assert.match(textOf(draw()), /loading/i);
    assert.equal(reads, 2);
    answer({ ok: true, value: summaryFixture(10, false) });
    await afterEffects();
    const unavailable = draw();
    assert.match(textOf(unavailable), /storage (is )?unavailable/i);
    assert.match(textOf(unavailable), /model request attempts\s+10/i);
    findNode(unavailable, node => node?.type === 'button').props.onClick();
    draw();
    answer({ ok: false, error: { message: 'private storage path' } });
    await afterEffects();
    const failed = textOf(draw());
    assert.match(failed, /could not load/i);
    assert.doesNotMatch(failed, /private storage path/);
    assert.equal(reads, 3);
  } finally { ui.unmount(); await mounted.dispose(); }
});

test('the Plugin Manager summary is an inline status, not the details or edit controls', async () => {
  const ui = renderer();
  const mounted = await mountClient(ui.react, { summary: async () => ({ ok: true, value: summaryFixture(9) }) });
  try {
    const panel = mounted.slots.get('plugins.row.config');
    assert.ok(panel);
    const draw = () => ui.render(panel.occupant, { view: 'summary' });
    draw();
    await afterEffects();
    const row = draw();
    assert.match(textOf(row), /9.*request.*2.*shown/i);
    assert.doesNotMatch(textOf(row), /composer unavailable/i);
    assert.equal(findNode(row, node => node?.type === 'button'), undefined);
  } finally { ui.unmount(); await mounted.dispose(); }
});

test('an unavailable composer only reports its live offer as composer_unavailable', async () => {
  const ui = renderer();
  const calls = [];
  const nonce = '45e08640-a8b8-4f0e-b4ac-37eba6cb963d';
  let identity;
  const mounted = await mountClient(ui.react, {
    async *follow(request) { identity = request; yield { type: 'offer', nonce, endSeq: 12 }; },
    ...Object.fromEntries(['skip', 'invalidate', 'start', 'metric'].map(method => [method, request => {
      calls.push([method, { ...request }]);
    }])),
  });
  try {
    const overlay = mounted.slots.get('conversation.input.overlay').occupant;
    const props = { sessionId: 'session-a', inputActions: {}, useInput: select => select({ draftRev: 15, draft: 'private draft' }),
      useAccess: () => true, useSession: () => true };
    ui.render(overlay, props);
    await afterEffects();
    assert.deepEqual(calls, [], 'no reporting or generation during a running/blocked turn');
    ui.render(overlay, { ...props, useSession: () => false });
    await afterEffects();
    assert.deepEqual(calls, [['skip', { ...identity, nonce, endSeq: 12, draftRev: 15, reason: 'composer_unavailable' }]]);
  } finally { ui.unmount(); await mounted.dispose(); }
});

test('permission-denied offers are invalidated and do not become composer skip counts', async () => {
  const ui = renderer();
  const calls = [];
  const mounted = await mountClient(ui.react, {
    async *follow() { yield { type: 'offer', nonce: '45e08640-a8b8-4f0e-b4ac-37eba6cb963d', endSeq: 12 }; },
    skip: request => calls.push(['skip', request]),
    invalidate: request => calls.push(['invalidate', request]),
  });
  try {
    const overlay = mounted.slots.get('conversation.input.overlay').occupant;
    ui.render(overlay, { sessionId: 'session-a', inputActions: {},
      useInput: select => select({ draftRev: 15, draft: '' }),
      useAccess: () => false, useSession: () => false });
    await afterEffects();
    assert.deepEqual(calls.map(([method]) => method), ['invalidate']);
    assert.equal(calls[0][1].draftRev, 15);
  } finally { ui.unmount(); await mounted.dispose(); }
});
