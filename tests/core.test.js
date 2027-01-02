import test from 'node:test';
import assert from 'node:assert/strict';

test('packaged WASM uses the same fixed eligibility and text checks as native Rust', async () => {
  const module = await import('../src/wasm.js').catch(() => null);
  assert.ok(module, 'WASM wrapper has not been implemented');
  const core = await module.loadCore();
  assert.equal(core.eligible(127, 0), true);
  assert.equal(core.eligible(127, 1000), true);
  for (const age of [1001, -1, 0.5, 2 ** 32, undefined]) assert.equal(core.eligible(127, age), false);
  for (let bit = 0; bit < 7; bit++) assert.equal(core.eligible(127 ^ (1 << bit), 0), false);
  assert.equal(core.eligible(255, 0), false);
  assert.equal(core.contextSafe('本轮：讨论改动\n测试通过。'), true);
  assert.equal(core.contextSafe('api_key=private'), false);
  assert.equal(core.candidateSafe('把这次改动跑一遍回归测试'), true);
  assert.equal(core.candidateSafe('文'.repeat(81)), false);
  assert.equal(core.candidateSafe('one\ntwo'), false);
});
