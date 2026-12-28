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
    config: () => ({ enabled: true, provider: 'test', model: 'small', dailyLimit: 20 }),
    generate: async () => { calls++; return { text: '["把这次改动跑一遍回归测试"]', complete: true }; }, ...extra });
  const received = [];
  const view = engine.attach('session-a', 'peer-a', 'composer-a', value => received.push(value));
  const finish = () => {
    engine.observe('session-a', { type: 'turn/start', seq: 1 });
    engine.observe('session-a', { type: 'user/message', seq: 2, text: sample.user, human: true });
    engine.observe('session-a', { type: 'request/header', seq: 3, provider: sample.provider });
    engine.observe('session-a', { type: 'assistant/message', seq: 4, text: sample.assistant });
    engine.observe('session-a', { type: 'turn/end', seq: 5, completed: true });
    return received.findLast(x => x.type === 'offer');
  };
  return { engine, view, received, finish, calls: () => calls, store, setTime: n => { time = n; } };
}

test('one live completed turn dispatches once and returns editable plain candidates', async () => {
  const s = await setup();
  const offer = s.finish();
  assert.ok(offer);
  const result = await s.engine.start('session-a', 'peer-a', offer.nonce, 0);
  assert.deepEqual(result.candidates, ['把这次改动跑一遍回归测试']);
  assert.equal(s.calls(), 1);
  assert.equal((await s.engine.start('session-a', 'peer-a', offer.nonce, 0)).status, 'skipped');
  assert.equal(s.calls(), 1);
  s.engine.dispose();
});

test('expired, foreign-peer, conflicting view, and disposed permits cannot dispatch', async () => {
  for (const kind of ['expired', 'foreign', 'conflict', 'dispose', 'invalidate']) {
    const s = await setup();
    const offer = s.finish();
    if (kind === 'expired') s.setTime(11_001);
    if (kind === 'conflict') s.engine.attach('session-a', 'peer-b', 'composer-b', () => {});
    if (kind === 'dispose') s.engine.dispose();
    if (kind === 'invalidate') s.engine.invalidate('session-a', 'peer-a', offer.nonce);
    const result = await s.engine.start('session-a', kind === 'foreign' ? 'peer-b' : 'peer-a', offer.nonce, 0);
    assert.equal(result.status, 'skipped', kind);
    assert.equal(s.calls(), 0, kind);
    s.engine.dispose();
  }
});

test('historic, failed, incomplete, untrusted, sensitive and mismatched-provider rounds offer nothing', async () => {
  for (const kind of ['history', 'failed', 'missing', 'untrusted', 'sensitive', 'provider']) {
    const s = await setup();
    if (kind !== 'history') s.engine.observe('session-a', { type: 'turn/start', seq: 1 });
    s.engine.observe('session-a', { type: 'user/message', seq: 2, text: kind === 'sensitive' ? 'api_key=private' : sample.user, human: kind !== 'untrusted' });
    s.engine.observe('session-a', { type: 'request/header', seq: 3, provider: kind === 'provider' ? 'other' : 'test' });
    if (kind !== 'missing') s.engine.observe('session-a', { type: 'assistant/message', seq: 4, text: sample.assistant });
    s.engine.observe('session-a', { type: 'turn/end', seq: 5, completed: kind !== 'failed' });
    assert.equal(s.received.some(x => x.type === 'offer'), false, kind);
    assert.equal(s.calls(), 0);
    s.engine.dispose();
  }
});

test('persistent reservation failure fails closed and never calls the model', async () => {
  const s = await setup({ store: { read: async () => undefined, write: async () => { throw Error('unavailable'); } } });
  const offer = s.finish();
  assert.equal((await s.engine.start('session-a', 'peer-a', offer.nonce, 0)).status, 'skipped');
  assert.equal(s.calls(), 0);
  s.engine.dispose();
});

test('quota survives engine restart and contains no conversation or session identifiers', async () => {
  let persisted;
  const store = { read: async () => persisted, write: async v => { persisted = structuredClone(v); } };
  for (let i = 0; i < 21; i++) {
    const s = await setup({ store });
    const offer = s.finish();
    const result = await s.engine.start('session-a', 'peer-a', offer.nonce, 0);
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
    assert.deepEqual((await s.engine.start('session-a', 'peer-a', offer.nonce, 0)).candidates ?? [], []);
    s.engine.dispose();
  }
  for (const extra of [{ complete: false }, { tool: true }]) {
    const s = await setup({ generate: async () => ({ text: '["Continue with tests"]', complete: true, ...extra }) });
    const offer = s.finish();
    assert.deepEqual((await s.engine.start('session-a', 'peer-a', offer.nonce, 0)).candidates ?? [], []);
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
  const pending = s.engine.start('session-a', 'peer-a', offer.nonce, 0);
  await ready;
  s.engine.invalidate('session-a', 'peer-a', offer.nonce);
  assert.equal(signal.aborted, true);
  release({ text: '["run tests"]', complete: true });
  assert.equal((await pending).status, 'skipped');
  s.engine.dispose();
});
