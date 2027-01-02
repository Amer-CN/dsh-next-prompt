import test from 'node:test';
import assert from 'node:assert/strict';
import { createBudget, emptyBudget, validateBudget } from '../src/budget.js';

const day = (values = {}) => ({
  dispatched: 0, shown: 0, accepted: 0, dismissed: 0, expired: 0,
  skipped: {
    ineligible_turn: 0,
    composer_unavailable: 0,
    route_or_reasoning_unsupported: 0,
    generation_empty_or_failed: 0,
    concurrency_busy: 0,
    offer_expired: 0,
  },
  ...values,
});
const legacyDay = () => ({
  dispatched: 20, shown: 7, accepted: 3, dismissed: 2, expired: 1,
  usageUnknown: 8, inputTokens: 1400, outputTokens: 64, latency: [4, 5, 6],
});

test('new ledger stores fixed aggregate counters and a finite skip map only', async () => {
  let saved;
  const budget = await createBudget({ read: async () => undefined, write: async value => { saved = structuredClone(value); } },
    () => Date.UTC(2027, 0, 2, 12));
  assert.deepEqual(budget.snapshot(), {
    windowDays: 30, dispatched: 0, shown: 0, accepted: 0, dismissed: 0, expired: 0,
    skipped: {
      ineligible_turn: 0, composer_unavailable: 0, route_or_reasoning_unsupported: 0,
      generation_empty_or_failed: 0, concurrency_busy: 0, offer_expired: 0,
    }, available: true,
  });
  assert.equal(budget.record('dispatched'), undefined);
  budget.record('skipped', 'ineligible_turn');
  budget.record('skipped', 'private_text');
  assert.equal(budget.snapshot().dispatched, 1);
  assert.equal(budget.snapshot().skipped.ineligible_turn, 1);
  assert.equal(Object.values(budget.snapshot().skipped).reduce((sum, value) => sum + value, 0), 1);
  await budget.close();
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.days['2027-01-02'], day({ dispatched: 1, skipped: {
    ineligible_turn: 1, composer_unavailable: 0, route_or_reasoning_unsupported: 0,
    generation_empty_or_failed: 0, concurrency_busy: 0, offer_expired: 0,
  } }));
  assert.doesNotMatch(JSON.stringify(saved), /session|conversation|candidate|provider|model|token|latency/i);
});

test('v1 migration preserves five action counts and discards billing detail', async () => {
  const legacy = { version: 1, days: { '2027-01-02': legacyDay() } };
  let saved = structuredClone(legacy);
  const budget = await createBudget({ read: async () => saved, write: async value => { saved = structuredClone(value); } },
    () => Date.UTC(2027, 0, 2, 12));
  assert.deepEqual(budget.snapshot(), {
    windowDays: 30, dispatched: 20, shown: 7, accepted: 3, dismissed: 2, expired: 1,
    skipped: {
      ineligible_turn: 0, composer_unavailable: 0, route_or_reasoning_unsupported: 0,
      generation_empty_or_failed: 0, concurrency_busy: 0, offer_expired: 0,
    }, available: true,
  });
  await budget.close();
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.days['2027-01-02'], day({ dispatched: 20, shown: 7, accepted: 3, dismissed: 2, expired: 1 }));
  assert.doesNotMatch(JSON.stringify(saved), /inputTokens|outputTokens|usageUnknown|latency/);
});

test('v1 migration keeps the rolling 30 UTC days and excludes future buckets', async () => {
  const legacy = { version: 1, days: {
    '2026-12-03': legacyDay(),
    '2026-12-04': legacyDay(),
    '2026-12-05': legacyDay(),
    '2027-01-02': legacyDay(),
    '2027-01-03': legacyDay(),
  } };
  let saved;
  const budget = await createBudget({ read: async () => legacy, write: async value => { saved = structuredClone(value); } },
    () => Date.UTC(2027, 0, 2));
  assert.deepEqual(Object.keys(budget.snapshot()).sort(), ['accepted', 'available', 'dismissed', 'dispatched', 'expired', 'shown', 'skipped', 'windowDays']);
  assert.equal(budget.snapshot().dispatched, 60);
  await budget.close();
  assert.deepEqual(Object.keys(saved.days).sort(), ['2026-12-04', '2026-12-05', '2027-01-02']);
});

test('ledger validation rejects excessive dates, extra data, unsafe counts and unknown skip codes', () => {
  const valid = emptyBudget();
  valid.days['2027-01-02'] = day();
  assert.deepEqual(validateBudget(valid), valid);
  assert.throws(() => validateBudget({ ...valid, secret: 'private' }));
  assert.throws(() => validateBudget({ version: 2, days: { '2027-01-02': { ...day(), body: 'private' } } }));
  const unknown = structuredClone(valid);
  unknown.days['2027-01-02'].skipped.session_text = 1;
  assert.throws(() => validateBudget(unknown));
  const unsafe = structuredClone(valid);
  unsafe.days['2027-01-02'].accepted = Number.MAX_SAFE_INTEGER + 1;
  assert.throws(() => validateBudget(unsafe));
  const tooMany = emptyBudget();
  for (let index = 0; index < 31; index++) {
    const date = new Date(Date.UTC(2027, 0, 1 + index)).toISOString().slice(0, 10);
    tooMany.days[date] = day();
  }
  assert.throws(() => validateBudget(tooMany));
  const badDate = emptyBudget();
  badDate.days['2027-02-30'] = day();
  assert.throws(() => validateBudget(badDate));
});

test('read and write failure leaves in-memory diagnostics available without rejecting record', async () => {
  const readFailed = await createBudget({ read: async () => { throw Error('private storage failure'); }, write: async () => {} },
    () => Date.UTC(2027, 0, 2));
  readFailed.record('skipped', 'composer_unavailable');
  assert.equal(readFailed.snapshot().available, false);
  assert.equal(readFailed.snapshot().skipped.composer_unavailable, 1);
  await readFailed.close();

  const writeFailed = await createBudget({ read: async () => undefined, write: async () => { throw Error('private storage failure'); } },
    () => Date.UTC(2027, 0, 2));
  assert.equal(writeFailed.record('dispatched'), undefined);
  assert.equal(writeFailed.snapshot().dispatched, 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writeFailed.snapshot().available, false);
  writeFailed.record('shown');
  assert.equal(writeFailed.snapshot().shown, 1);
  await writeFailed.close();
});

test('a pending storage write does not delay in-memory record or snapshot', async () => {
  let finish;
  const budget = await createBudget({ read: async () => undefined, write: () => new Promise(resolve => { finish = resolve; }) },
    () => Date.UTC(2027, 0, 2));
  budget.record('dispatched');
  assert.equal(budget.snapshot().dispatched, 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof finish, 'function');
  finish();
  await budget.close();
});
