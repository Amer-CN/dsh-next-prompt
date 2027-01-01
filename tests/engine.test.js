import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from '../src/wasm.js';

const source = await import('../src/engine.js').catch(() => null);
const core = await loadCore();
const sample = { user: '完成这次改动并检查测试。', assistant: '改动已完成，下一步可以运行回归测试。', provider: 'test', model: 'small' };

async function setup(extra = {}) {
  assert.ok(source, 'Suggestion engine is not implemented');
  let time = 10_000;
  let calls = 0;
  let saved;
  const store = { read: async () => saved, write: async value => { saved = structuredClone(value); } };
  const engine = await source.createEngine({ core, store, now: () => time,
    monotonic: () => time,
    config: () => ({ dailyLimit: 20 }),
    generate: async () => { calls++; return { text: '["把这次改动跑一遍回归测试"]', complete: true }; }, ...extra });
  const received = [];
  const view = engine.attach('session-a', 'peer-a', 'composer-a', value => received.push(value));
  let seq = 0, turn = 0;
  const finish = (route = sample) => {
    turn++;
    engine.observe('session-a', { type: 'turn/start', seq: ++seq, turn });
    engine.observe('session-a', { type: 'user/message', seq: ++seq, text: sample.user, human: true });
    engine.observe('session-a', { type: 'assistant/message', seq: ++seq, turn, text: sample.assistant, provider: route.provider, model: route.model });
    engine.observe('session-a', { type: 'turn/end', seq: ++seq, turn, completed: true });
    const offer = received.findLast(x => x.type === 'offer');
    return offer && { ...offer, composerId: 'composer-a', draftRev: 0 };
  };
  return { engine, view, received, finish, calls: () => calls, store, setTime: n => { time = n; } };
}

test('one live completed turn dispatches once and returns editable plain candidates', async () => {
  const s = await setup();
  const offer = s.finish();
  assert.ok(offer);
  const result = await s.engine.start('session-a', 'peer-a', offer);
  assert.deepEqual(result.candidates, ['把这次改动跑一遍回归测试']);
  assert.equal(s.calls(), 1);
  assert.equal((await s.engine.start('session-a', 'peer-a', offer)).status, 'skipped');
  assert.equal(s.calls(), 1);
  s.engine.dispose();
});

test('active engine ignores legacy enabled values', async t => {
  for (const config of [
    { dailyLimit: 20 },
    { enabled: false, dailyLimit: 20 },
    { enabled: true, dailyLimit: 20 },
  ]) {
    await t.test(JSON.stringify(config), async () => {
      const generated = [];
      const s = await setup({ config: () => config, generate: async ({ provider, model }) => {
        generated.push({ provider, model });
        return { text: '["继续检查回归结果"]', complete: true };
      } });
      try {
        const route = { provider: 'custom-provider', model: 'model-a' };
        const offer = s.finish(route);
        assert.ok(offer);
        const result = await s.engine.start('session-a', 'peer-a', offer);
        assert.equal(result.status, 'ok');
        assert.deepEqual(generated, [route]);
      } finally { await s.engine.dispose(); }
    });
  }
});

test('active engine keeps invalid daily limits fail closed', async () => {
  for (const dailyLimit of [0, 21]) {
    const s = await setup({ config: () => ({ dailyLimit }) });
    assert.equal(s.finish(), undefined, `dailyLimit=${dailyLimit}`);
    assert.equal(s.calls(), 0, `dailyLimit=${dailyLimit}`);
    await s.engine.dispose();
  }
});

test('unreadable engine configuration still prevents dispatch', async () => {
  const s = await setup({ config: () => { throw Error('unavailable'); } });
  assert.equal(s.finish(), undefined);
  assert.equal(s.calls(), 0);
  await s.engine.dispose();
});

test('engine inherits the exact provider and model from each completed assistant turn', async () => {
  const generated = [];
  const s = await setup({
    config: () => ({ dailyLimit: 20 }),
    generate: async options => {
      generated.push({ provider: options.provider, model: options.model });
      return { text: '["继续检查回归结果"]', complete: true };
    },
  });
  const routeA = { provider: 'custom-provider-a', model: 'model-a' };
  const offerA = s.finish(routeA);
  assert.ok(offerA);
  assert.equal((await s.engine.start('session-a', 'peer-a', offerA)).status, 'ok');

  const routeB = { provider: 'custom-provider-b', model: 'model-b' };
  const offerB = s.finish(routeB);
  assert.ok(offerB);
  assert.equal((await s.engine.start('session-a', 'peer-a', offerB)).status, 'ok');
  assert.deepEqual(generated, [routeA, routeB]);
  await s.engine.dispose();
});

test('expired, foreign-peer, conflicting view, and disposed permits cannot dispatch', async () => {
  for (const kind of ['expired', 'foreign', 'conflict', 'dispose', 'invalidate']) {
    const s = await setup();
    const offer = s.finish();
    if (kind === 'expired') s.setTime(11_001);
    if (kind === 'conflict') s.engine.attach('session-a', 'peer-b', 'composer-b', () => {});
    if (kind === 'dispose') s.engine.dispose();
    if (kind === 'invalidate') s.engine.invalidate('session-a', 'peer-a', offer);
    const result = await s.engine.start('session-a', kind === 'foreign' ? 'peer-b' : 'peer-a', offer);
    assert.equal(result.status, 'skipped', kind);
    assert.equal(s.calls(), 0, kind);
    s.engine.dispose();
  }
});

test('historic, failed, incomplete, untrusted and sensitive rounds offer nothing', async () => {
  for (const kind of ['history', 'failed', 'missing', 'untrusted', 'sensitive']) {
    const s = await setup();
    if (kind !== 'history') s.engine.observe('session-a', { type: 'turn/start', seq: 1, turn: 1 });
    s.engine.observe('session-a', { type: 'user/message', seq: 2, text: kind === 'sensitive' ? 'api_key=private' : sample.user, human: kind !== 'untrusted' });
    if (kind !== 'missing') s.engine.observe('session-a', { type: 'assistant/message', seq: 4, turn: 1, text: sample.assistant, provider: 'test', model: 'small' });
    s.engine.observe('session-a', { type: 'turn/end', seq: 5, turn: 1, completed: kind !== 'failed' });
    assert.equal(s.received.some(x => x.type === 'offer'), false, kind);
    assert.equal(s.calls(), 0);
    s.engine.dispose();
  }
});

test('independent tool events make the completed turn unsafe', async () => {
  const s = await setup();
  s.engine.observe('session-a', { type: 'turn/start', seq: 1, turn: 1 });
  s.engine.observe('session-a', { type: 'user/message', seq: 2, text: sample.user, human: true });
  s.engine.observe('session-a', { type: 'unsafe', seq: 3 });
  s.engine.observe('session-a', { type: 'assistant/message', seq: 4, turn: 1, text: sample.assistant, provider: sample.provider, model: sample.model });
  s.engine.observe('session-a', { type: 'turn/end', seq: 5, turn: 1, completed: true });
  assert.equal(s.received.some(value => value.type === 'offer'), false);
  assert.equal(s.calls(), 0);
  await s.engine.dispose();
});

test('persistent reservation failure fails closed and never calls the model', async () => {
  const s = await setup({ store: { read: async () => undefined, write: async () => { throw Error('unavailable'); } } });
  const offer = s.finish();
  assert.equal((await s.engine.start('session-a', 'peer-a', offer)).status, 'skipped');
  assert.equal(s.calls(), 0);
  s.engine.dispose();
});

test('quota survives engine restart and contains no conversation or session identifiers', async () => {
  let persisted;
  const store = { read: async () => persisted, write: async v => { persisted = structuredClone(v); } };
  for (let i = 0; i < 21; i++) {
    const s = await setup({ store });
    const offer = s.finish();
    const result = await s.engine.start('session-a', 'peer-a', offer);
    assert.equal(result.status, i < 20 ? 'ok' : 'skipped');
    assert.equal(s.calls(), i < 20 ? 1 : 0);
    s.engine.dispose();
  }
  const json = JSON.stringify(persisted);
  assert.ok(!json.includes('session-a') && !json.includes(sample.user) && !json.includes('回归测试'));
  assert.equal(persisted.days['1970-01-01'].dispatched, 20);
});

test('malformed, incomplete, tool, overlong and duplicate outputs cannot escape validation', async () => {
  for (const text of ['oops', '["ok", 2]', '["a","b","c","d"]', JSON.stringify(['文'.repeat(81)]), '["api_key=secret"]']) {
    const s = await setup({ generate: async () => ({ text, complete: true }) });
    const offer = s.finish();
    assert.deepEqual((await s.engine.start('session-a', 'peer-a', offer)).candidates ?? [], []);
    s.engine.dispose();
  }
  for (const extra of [{ complete: false }, { tool: true }]) {
    const s = await setup({ generate: async () => ({ text: '["Continue with tests"]', complete: true, ...extra }) });
    const offer = s.finish();
    assert.deepEqual((await s.engine.start('session-a', 'peer-a', offer)).candidates ?? [], []);
    s.engine.dispose();
  }
});

test('invalidation during generation aborts the signal and rejects late results', async () => {
  let release;
  let entered;
  const ready = new Promise(r => { entered = r; });
  let signal;
  const s = await setup({ generate: async options => { signal = options.signal; entered(); return new Promise(r => { release = r; }); } });
  const offer = s.finish();
  const pending = s.engine.start('session-a', 'peer-a', offer);
  await ready;
  s.engine.invalidate('session-a', 'peer-a', offer);
  assert.equal(signal.aborted, true);
  release({ text: '["run tests"]', complete: true });
  assert.equal((await pending).status, 'skipped');
  s.engine.dispose();
});

test('timed out uncooperative provider keeps the real in-flight gate across engine replacement', async () => {
  const gate = { permit: null };
  let resolve;
  const a = await setup({ gate, timeoutMs: 10, generate: () => new Promise(r => { resolve = r; }) });
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    assert.equal((await a.engine.start('session-a', 'peer-a', a.finish())).status, 'skipped');
    await a.engine.dispose();
    assert.ok(gate.permit);
    const b = await setup({ gate });
    assert.equal((await b.engine.start('session-a', 'peer-a', b.finish())).status, 'skipped');
    assert.equal(b.calls(), 0);
    resolve({ complete: true, text: '["late"]' });
    await new Promise(setImmediate);
    assert.equal(gate.permit, null);
    await b.engine.dispose();
  } finally { clearTimeout(keepAlive); }
});

test('foreign composer, wrong end sequence, peer, revision and liveness check cannot dispatch', async () => {
  for (const type of ['composer', 'end', 'peer', 'revision', 'check']) {
    const s = await setup();
    const permit = s.finish();
    const invalid = { ...permit, ...(type === 'composer' ? { composerId: 'other' } : type === 'end' ? { endSeq: 0 } : type === 'revision' ? { draftRev: -1 } : {}) };
    const p = type === 'peer' ? {} : 'peer-a';
    assert.equal((await s.engine.start('session-a', p, invalid, undefined, () => type !== 'check')).status, 'skipped');
    assert.equal(s.calls(), 0);
    await s.engine.dispose();
  }
});

test('volatile daily limits are read through their public getter', async () => {
  const s = await setup({ config: () => ({ dailyLimit: { get: () => 1 } }) });
  const offer = s.finish();
  assert.equal((await s.engine.start('session-a', 'peer-a', offer)).status, 'ok');
  assert.equal((await s.engine.start('session-a', 'peer-a', s.finish())).status, 'skipped');
  assert.equal(s.calls(), 1);
  await s.engine.dispose();
});
