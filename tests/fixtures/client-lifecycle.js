// Synthetic hook scheduling only; DOM, shipped Client, and composer adapter remain real.
const fixture = window.clientLifecycle = { running: false, allowed: true, follows: [], starts: [], metrics: [] };
const cells = [], layouts = [], effects = [];
let cursor = 0, rendering = false, queued = false, component;
const cell = init => {
  if (!rendering) throw Error('Hook called outside render');
  const index = cursor++;
  return cells[index] ??= init();
};
const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
const effect = (list, run, deps) => {
  const entry = cell(() => ({}));
  if (!same(entry.deps, deps)) {
    entry.deps = deps;
    list.push(() => { entry.cleanup?.(); entry.cleanup = run(); });
  }
};
const schedule = () => {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; fixture.render(); });
};
const React = {
  createElement: (tag, props, ...children) => ({ tag, props: props ?? {}, children }),
  useRef: value => cell(() => ({ current: value })),
  useMemo: (factory, deps) => {
    const entry = cell(() => ({}));
    if (!same(entry.deps, deps)) { entry.value = factory(); entry.deps = deps; }
    return entry.value;
  },
  useState: initial => {
    const entry = cell(() => ({ value: initial }));
    return [entry.value, value => { entry.value = value; schedule(); }];
  },
  useLayoutEffect: (run, deps) => effect(layouts, run, deps),
  useEffect: (run, deps) => effect(effects, run, deps),
};
const commit = (tree, existing) => {
  if (tree === false || tree == null) return document.createTextNode('');
  if (typeof tree !== 'object') return document.createTextNode(String(tree));
  const node = existing ?? document.createElement(tree.tag);
  for (const [key, value] of Object.entries(tree.props)) {
    if (key === 'ref') value.current = node;
    else if (key === 'style') Object.assign(node.style, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key !== 'key') {
      if (value === undefined) node.removeAttribute(key);
      else node.setAttribute(key, String(value));
    }
  }
  node.replaceChildren(...tree.children.flat().map(child => commit(child)));
  return node;
};
const input = { draft: '', draftRev: 0, phase: 'plain', occurrences: [], attachmentIds: [], queue: [] };
const inputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: input.draftRev }),
  insertText: () => { throw Error('Lifecycle test must not insert or send'); },
};
const props = {
  sessionId: 'a', inputActions,
  useInput: selector => { if (!rendering) throw Error('Input hook outside render'); return selector(input); },
  useAccess: () => { if (!rendering) throw Error('Access hook outside render'); return fixture.allowed; },
  useSession: selector => {
    if (!rendering) throw Error('Session hook outside render');
    return selector({ running: fixture.running, pendingInteraction: false });
  },
};
const remote = { $mount: async () => async () => {}, nextPrompt: {
  follow(request, signal) {
    const frames = [];
    let wake;
    const handle = {
      request, signal,
      push(frame) { if (wake) { const send = wake; wake = null; send({ value: frame, done: false }); } else frames.push(frame); },
      [Symbol.asyncIterator]() { return this; },
      next() {
        if (signal.aborted) return Promise.resolve({ done: true });
        if (frames.length) return Promise.resolve({ value: frames.shift(), done: false });
        return new Promise(resolve => { wake = resolve; });
      },
    };
    signal.addEventListener('abort', () => { wake?.({ done: true }); wake = null; }, { once: true });
    fixture.follows.push(handle);
    return handle;
  },
  async start(request) {
    fixture.starts.push(request);
    return { ok: true, value: { status: 'ok', candidates: ['继续运行回归测试'], ttlMs: 30_000 } };
  },
  async metric(request) { fixture.metrics.push(request); return { ok: true }; },
  async invalidate() { return { ok: true }; },
} };
const ctx = { remote,
  slots: {
    inject(_name, register) { component = register(); },
    register(_options, occupant) { return occupant; },
  },
  effect(run) { fixture.ready = run(); },
};
window.clientRecord.factory(specifier => {
  if (specifier !== 'react') throw Error('Unexpected Client dependency');
  return React;
}).apply(ctx);
fixture.render = () => {
  cursor = 0;
  rendering = true;
  let tree;
  try { tree = component(props); } finally { rendering = false; }
  commit(tree, document.querySelector('#client-anchor'));
  for (const run of layouts.splice(0)) run();
  for (const run of effects.splice(0)) run();
};
fixture.dispose = () => { for (const entry of cells) entry.cleanup?.(); };
