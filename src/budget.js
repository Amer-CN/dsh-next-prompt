const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SKIP_REASONS = Object.freeze([
  'ineligible_turn', 'composer_unavailable', 'route_or_reasoning_unsupported',
  'generation_empty_or_failed', 'concurrency_busy', 'offer_expired',
]);
const ACTIONS = Object.freeze(['dispatched', 'shown', 'accepted', 'dismissed', 'expired']);
const LEGACY_FIELDS = Object.freeze([
  ...ACTIONS, 'usageUnknown', 'inputTokens', 'outputTokens', 'latency',
]);
const LEGACY_COUNTS = Object.freeze([
  ...ACTIONS, 'usageUnknown', 'inputTokens', 'outputTokens',
]);
const plain = value => value && Object.getPrototypeOf(value) === Object.prototype;
const emptySkipped = () => Object.fromEntries(SKIP_REASONS.map(reason => [reason, 0]));
const emptyDay = () => ({
  dispatched: 0, shown: 0, accepted: 0, dismissed: 0, expired: 0, skipped: emptySkipped(),
});
export const emptyBudget = () => ({ version: 2, days: {} });

function validDay(value) {
  if (!DAY.test(value)) return false;
  try { return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value; }
  catch { return false; }
}

function validCount(value) { return Number.isSafeInteger(value) && value >= 0; }

/** Accept v1 only for migration; durable writes always use the redacted v2 schema. */
export function validateBudget(state) {
  if (!plain(state) || ![1, 2].includes(state.version) || !plain(state.days)
    || Object.keys(state.days).length > 30 || Object.keys(state).some(key => !['version', 'days'].includes(key))) {
    throw Error('Invalid prediction diagnostics');
  }
  const v2Fields = [...ACTIONS, 'skipped'];
  for (const [date, row] of Object.entries(state.days)) {
    if (!validDay(date) || !plain(row) || Object.keys(row).some(key => !(state.version === 1
      ? LEGACY_FIELDS.includes(key) : v2Fields.includes(key)))) throw Error('Invalid prediction diagnostics');
    const fields = state.version === 1 ? LEGACY_COUNTS : ACTIONS;
    if (fields.some(field => !validCount(row[field]))) throw Error('Invalid prediction diagnostics');
    if (state.version === 1) {
      if (row.dispatched > 20 || !Array.isArray(row.latency) || row.latency.length !== 3
        || row.latency.some(value => !validCount(value))) throw Error('Invalid prediction diagnostics');
    } else {
      if (!plain(row.skipped) || Object.keys(row).length !== v2Fields.length
        || Object.keys(row.skipped).length !== SKIP_REASONS.length
        || Object.keys(row.skipped).some(reason => !SKIP_REASONS.includes(reason))
        || SKIP_REASONS.some(reason => !validCount(row.skipped[reason]))) throw Error('Invalid prediction diagnostics');
    }
  }
  return structuredClone(state);
}

const dateKey = now => new Date(now()).toISOString().slice(0, 10);
const cutoffFor = day => new Date(Date.parse(`${day}T00:00:00.000Z`) - 29 * 86_400_000).toISOString().slice(0, 10);

function convert(state, today) {
  const cutoff = cutoffFor(today);
  const days = {};
  for (const [date, row] of Object.entries(state.days)) {
    if (date < cutoff || date > today) continue;
    days[date] = state.version === 1
      ? { dispatched: row.dispatched, shown: row.shown, accepted: row.accepted,
        dismissed: row.dismissed, expired: row.expired, skipped: emptySkipped() }
      : row;
  }
  return { version: 2, days };
}

function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

export async function createBudget(store, now) {
  let state = emptyBudget();
  let available = true;
  let migrated = false;
  try {
    const saved = await store.read();
    if (saved !== undefined) {
      const checked = validateBudget(saved);
      state = convert(checked, dateKey(now));
      migrated = checked.version !== 2 || !same(checked, state);
    }
  } catch { available = false; }

  let writes = Promise.resolve();
  let closing = false;
  let closed = false;
  const persist = snapshot => {
    const value = structuredClone(snapshot);
    writes = writes.then(async () => {
      if (!available || closed) return;
      try { await store.write(value); }
      catch { available = false; }
    });
  };
  if (migrated && available) persist(state);

  const snapshot = () => {
    const counts = { windowDays: 30, dispatched: 0, shown: 0, accepted: 0, dismissed: 0, expired: 0,
      skipped: emptySkipped(), available: available && !closed };
    for (const row of Object.values(state.days)) {
      for (const field of ACTIONS) counts[field] = Number.isSafeInteger(counts[field] + row[field])
        ? counts[field] + row[field] : Number.MAX_SAFE_INTEGER;
      for (const reason of SKIP_REASONS) counts.skipped[reason] = Number.isSafeInteger(counts.skipped[reason] + row.skipped[reason])
        ? counts.skipped[reason] + row.skipped[reason] : Number.MAX_SAFE_INTEGER;
    }
    return counts;
  };

  return {
    record(field, reason) {
      if (closed || closing) return;
      if (field === 'skipped') {
        if (!SKIP_REASONS.includes(reason)) return;
      } else if (!ACTIONS.includes(field) || reason !== undefined) return;
      const today = dateKey(now);
      const cutoff = cutoffFor(today);
      const next = structuredClone(state);
      next.days = Object.fromEntries(Object.entries(next.days).filter(([date]) => date >= cutoff && date <= today));
      next.days[today] ??= emptyDay();
      const target = field === 'skipped' ? next.days[today].skipped : next.days[today];
      const key = field === 'skipped' ? reason : field;
      if (!validCount(target[key]) || target[key] === Number.MAX_SAFE_INTEGER) return;
      target[key]++;
      state = next;
      if (available) persist(next);
    },
    snapshot,
    async close() {
      if (closed) return;
      closing = true;
      await writes;
      closed = true;
    },
  };
}
