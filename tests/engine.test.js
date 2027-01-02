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
    generate: async options => { options.onRequestStart?.(); calls++; return { text: '["把这次改动跑一遍回归测试"]', complete: true }; }, ...extra });
  const received = [];
  const view = engine.attach('session-a', 'peer-a', 'composer-a', value => received.push(value));
  let seq = 0, turn = 0;
  const finish = (route = sample) => {
    turn++;
    engine.observe('session-a', { type: 'turn/start', seq: ++seq, turn });
    engine.observe('session-a', { type: 'user/message', seq: ++seq, text: sample.user, human: true });
    engine.observe('session-a', { type: 'assistant/message', seq: ++seq, turn, text: sample.assistant, provider: route.provider, model: route.model });
    engine.observe('session-a', { type: 'turn/end', seq: ++seq, turn, completed: true });
    const offer = received.find(x => x.type === 'offer' && x.endSeq === seq);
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

test('an unused matching offer records one composer skip and cannot start afterwards', async () => {
  const s = await setup();
  try {
    const offer = { ...s.finish(), draftRev: 14 };
    assert.equal(s.engine.skip('session-a', 'peer-a', offer, 'composer_unavailable'), true);
    assert.equal(s.engine.skip('session-a', 'peer-a', offer, 'composer_unavailable'), false);
    assert.equal((await s.engine.start('session-a', 'peer-a', offer)).status, 'skipped');
    assert.equal(s.engine.stats().skipped.composer_unavailable, 1);
    assert.equal(s.engine.stats().dispatched, 0);
    assert.equal(s.calls(), 0);
  } finally { await s.engine.dispose(); }
});

test('foreign, malformed, and host-only skip reports leave the offer usable', async () => {
  const s = await setup();
  try {
    const offer = s.finish();
    for (const [session, peer, lease, reason] of [
      ['other-session', 'peer-a', offer], ['session-a', 'peer-b', offer],
      ['session-a', 'peer-a', { ...offer, nonce: 'wrong' }],
      ['session-a', 'peer-a', { ...offer, composerId: 'wrong' }],
      ['session-a', 'peer-a', { ...offer, endSeq: offer.endSeq + 1 }],
      ['session-a', 'peer-a', { ...offer, draftRev: -1 }],
      ['session-a', 'peer-a', { ...offer, draftRev: undefined }],
      ['session-a', 'peer-a', offer, 'concurrency_busy'],
    ]) assert.equal(s.engine.skip(session, peer, lease, reason ?? 'composer_unavailable'), false);
    assert.equal(Object.values(s.engine.stats().skipped).reduce((sum, count) => sum + count, 0), 0);
    assert.equal((await s.engine.start('session-a', 'peer-a', offer)).status, 'ok');
  } finally { await s.engine.dispose(); }
});

test('expired, in-use and settled offers cannot add composer skip counts', async () => {
  const s = await setup();
  try {
    const expired = s.finish();
    s.setTime(11_001);
    assert.equal(s.engine.skip('session-a', 'peer-a', expired, 'composer_unavailable'), false);
    const lease = { ...s.finish(), draftRev: 9 };
    const running = s.engine.start('session-a', 'peer-a', lease);
    assert.equal(s.engine.skip('session-a', 'peer-a', { ...lease, draftRev: 10 }, 'composer_unavailable'), false);
    assert.equal(s.engine.skip('session-a', 'peer-a', lease, 'composer_unavailable'), false);
    assert.equal((await running).status, 'ok');
    await s.engine.metric('session-a', 'peer-a', lease, 'shown');
    await s.engine.metric('session-a', 'peer-a', lease, 'accepted');
    assert.equal(s.engine.skip('session-a', 'peer-a', lease, 'composer_unavailable'), false);
    assert.equal(s.engine.stats().skipped.composer_unavailable, 0);
    assert.equal(s.engine.stats().accepted, 1);
  } finally { await s.engine.dispose(); }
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

test('legacy daily limit and its volatile accessor cannot block a subsequent turn', async t => {
  for (const [label, config] of [
    ['one', () => ({ dailyLimit: 1 })],
    ['invalid', () => ({ dailyLimit: 0 })],
    ['oversized', () => ({ dailyLimit: 21 })],
    ['unreadable', () => ({ get dailyLimit() { throw Error('legacy config read'); } })],
  ]) await t.test(label, async () => {
    const s = await setup({ config });
    try {
      for (let i = 0; i < 2; i++) {
        const offer = s.finish();
        assert.ok(offer);
        assert.equal((await s.engine.start('session-a', 'peer-a', offer)).status, 'ok');
      }
      assert.equal(s.calls(), 2);
    } finally { await s.engine.dispose(); }
  });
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

test('a failed diagnostic store write does not block the model', async () => {
  const s = await setup({ store: { read: async () => undefined, write: async () => { throw Error('unavailable'); } } });
  const offer = s.finish();
  assert.equal((await s.engine.start('session-a', 'peer-a', offer)).status, 'ok');
  assert.equal(s.calls(), 1);
  assert.equal(s.engine.stats().dispatched, 1);
  assert.equal(s.engine.stats().available, false);
  await s.engine.dispose();
});

test('a failed diagnostic store read does not block the model', async () => {
  const s = await setup({ store: {
    read: async () => { throw Error('private storage failure'); },
    write: async () => { throw Error('private storage failure'); },
  } });
  const offer = s.finish();
  assert.equal((await s.engine.start('session-a', 'peer-a', offer)).status, 'ok');
  assert.equal(s.calls(), 1);
  assert.equal(s.engine.stats().dispatched, 1);
  assert.equal(s.engine.stats().available, false);
  await s.engine.dispose();
});

test('twenty-one sequential eligible turns on the same UTC day each dispatch once', async () => {
  const s = await setup({ config: () => ({ dailyLimit: 20 }) });
  try {
    for (let i = 1; i <= 21; i++) {
      const offer = s.finish();
      assert.ok(offer, `turn ${i} offered`);
      assert.equal((await s.engine.start('session-a', 'peer-a', offer)).status, 'ok', `turn ${i} generated`);
      assert.equal((await s.engine.start('session-a', 'peer-a', offer)).status, 'skipped');
      assert.equal(s.calls(), i);
    }
  } finally { await s.engine.dispose(); }
});

test('migrated v1 ledger with twenty dispatches does not block the next request', async () => {
  let saved = { version: 1, days: { '1970-01-01': {
    dispatched: 20, shown: 4, accepted: 1, dismissed: 1, expired: 0,
    usageUnknown: 3, inputTokens: 400, outputTokens: 32, latency: [1, 2, 3],
  } } };
  const store = { read: async () => saved, write: async value => { saved = structuredClone(value); } };
  const s = await setup({ store });
  try {
    assert.equal((await s.engine.start('session-a', 'peer-a', s.finish())).status, 'ok');
    assert.equal(s.calls(), 1);
    assert.equal(s.engine.stats().dispatched, 21);
  } finally { await s.engine.dispose(); }
  assert.equal(saved.version, 2);
  assert.equal(saved.days['1970-01-01'].dispatched, 21);
  assert.equal(JSON.stringify(saved).includes('inputTokens'), false);
  assert.equal(JSON.stringify(saved).includes(sample.user), false);
});

test('completed but ineligible turns accrue only the fixed ineligible reason', async () => {
  const s = await setup();
  for (const kind of ['failed', 'sensitive']) {
    const turn = kind === 'failed' ? 1 : 2;
    s.engine.observe('session-a', { type: 'turn/start', seq: turn * 10, turn });
    s.engine.observe('session-a', { type: 'user/message', seq: turn * 10 + 1,
      text: kind === 'sensitive' ? 'api_key=private' : sample.user, human: true });
    s.engine.observe('session-a', { type: 'assistant/message', seq: turn * 10 + 2, turn,
      text: sample.assistant, provider: sample.provider, model: sample.model });
    s.engine.observe('session-a', { type: 'turn/end', seq: turn * 10 + 3, turn, completed: kind !== 'failed' });
  }
  assert.equal(s.engine.stats().skipped.ineligible_turn, 2);
  assert.equal(s.calls(), 0);
  await s.engine.dispose();
});

test('expired unused offers and busy concurrency record bounded reason codes', async () => {
  const expired = await setup();
  const stale = expired.finish();
  expired.setTime(11_001);
  assert.equal((await expired.engine.start('session-a', 'peer-a', stale)).reason, 'offer_expired');
  assert.equal(expired.engine.stats().skipped.offer_expired, 1);
  await expired.engine.dispose();

  const gate = { permit: null };
  let release, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const first = await setup({ gate, generate: async options => {
    options.onRequestStart(); entered(); return new Promise(resolve => { release = resolve; });
  } });
  const second = await setup({ gate });
  const active = first.engine.start('session-a', 'peer-a', first.finish());
  await ready;
  const blocked = await second.engine.start('session-a', 'peer-a', second.finish());
  assert.equal(blocked.reason, 'concurrency_busy');
  assert.equal(second.engine.stats().skipped.concurrency_busy, 1);
  release({ complete: true, text: '["test"]' });
  await active;
  await first.engine.dispose();
  await second.engine.dispose();
});

test('route failures and empty generations record fixed reasons without raw errors', async () => {
  const unsupported = await setup({ generate: async () => { throw Object.assign(Error('private provider detail'), {
    code: 'route_or_reasoning_unsupported',
  }); } });
  const routeResult = await unsupported.engine.start('session-a', 'peer-a', unsupported.finish());
  assert.equal(routeResult.reason, 'route_or_reasoning_unsupported');
  assert.equal(unsupported.engine.stats().dispatched, 0);
  assert.equal(unsupported.engine.stats().skipped.route_or_reasoning_unsupported, 1);
  assert.doesNotMatch(JSON.stringify(unsupported.engine.stats()), /private provider detail/);
  await unsupported.engine.dispose();

  const empty = await setup({ generate: async options => {
    options.onRequestStart(); return { complete: true, text: '[]' };
  } });
  const emptyResult = await empty.engine.start('session-a', 'peer-a', empty.finish());
  assert.equal(emptyResult.reason, 'generation_empty_or_failed');
  assert.equal(empty.engine.stats().dispatched, 1);
  assert.equal(empty.engine.stats().skipped.generation_empty_or_failed, 1);
  await empty.engine.dispose();
});

test('shown and accepted metrics update a body-free aggregate summary', async () => {
  const s = await setup();
  const result = await s.engine.start('session-a', 'peer-a', s.finish());
  const lease = { sessionId: 'session-a', composerId: 'composer-a', nonce: result.nonce,
    endSeq: result.endSeq, draftRev: result.draftRev };
  await s.engine.metric('session-a', 'peer-a', lease, 'shown');
  await s.engine.metric('session-a', 'peer-a', lease, 'accepted');
  assert.deepEqual(s.engine.stats(), {
    windowDays: 30, dispatched: 1, shown: 1, accepted: 1, dismissed: 0, expired: 0,
    skipped: {
      ineligible_turn: 0, composer_unavailable: 0, route_or_reasoning_unsupported: 0,
      generation_empty_or_failed: 0, concurrency_busy: 0, offer_expired: 0,
    }, available: true,
  });
  assert.doesNotMatch(JSON.stringify(s.engine.stats()), /把这次改动|session-a|peer-a|provider|model/);
  await s.engine.dispose();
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
