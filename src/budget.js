const DAY = /^\d{4}-\d{2}-\d{2}$/;
const emptyDay = () => ({ dispatched: 0, shown: 0, accepted: 0, dismissed: 0, expired: 0, usageUnknown: 0, inputTokens: 0, outputTokens: 0, latency: [0, 0, 0] });
export const emptyBudget = () => ({ version: 1, days: {} });
const plain = o => o && Object.getPrototypeOf(o) === Object.prototype;

/** A durable record never contains text, identifiers or arbitrary object fields. */
export function validateBudget(state) {
  if (!plain(state) || state.version !== 1 || !plain(state.days) || Object.keys(state.days).length > 30
    || Object.keys(state).some(k => !['version', 'days'].includes(k))) throw Error('Invalid prediction quota');
  const fields = Object.keys(emptyDay());
  for (const [day, row] of Object.entries(state.days)) {
    if (!DAY.test(day) || !plain(row) || row.dispatched > 20 || Object.keys(row).some(k => !fields.includes(k))) throw Error('Invalid prediction quota');
    for (const field of fields) {
      const v = row[field];
      if (field === 'latency' ? !Array.isArray(v) || v.length !== 3 || v.some(x => !Number.isSafeInteger(x) || x < 0)
        : !Number.isSafeInteger(v) || v < 0) throw Error('Invalid prediction quota');
    }
  }
  return structuredClone(state);
}

export async function createBudget(store, now) {
  let state;
  let available = true;
  try {
    const saved = await store.read();
    state = saved === undefined ? emptyBudget() : validateBudget(saved);
  } catch { state = emptyBudget(); available = false; }
  let writes = Promise.resolve();
  let closed = false;
  const dayKey = () => new Date(now()).toISOString().slice(0, 10);
  const row = () => state.days[dayKey()] ?? emptyDay();
  const persist = async next => {
    try { await store.write(structuredClone(next)); state = next; return true; }
    catch { available = false; return false; }
  };
  return {
    snapshot() { return { available: available && !closed, day: dayKey(), ...structuredClone(row()), costKnown: false }; },
    async reserve(limit) {
      let reservedDay = null;
      writes = writes.then(async () => {
        if (closed || !available || !Number.isInteger(limit) || limit < 1 || limit > 20) return;
        const day = dayKey();
        if (Object.keys(state.days).some(key => key > day) || row().dispatched >= limit) return;
        const next = structuredClone(state);
        next.days[day] ??= emptyDay();
        next.days[day].dispatched++;
        const cutoff = new Date(Date.parse(day) - 29 * 86_400_000).toISOString().slice(0, 10);
        for (const old of Object.keys(next.days)) if (old < cutoff) delete next.days[old];
        if (await persist(next)) reservedDay = day;
      });
      await writes;
      return reservedDay;
    },
    async record(day, field, value = 1) {
      writes = writes.then(async () => {
        if (closed || !available || !Number.isSafeInteger(value) || value < 0 || !['shown', 'accepted', 'dismissed', 'expired', 'usageUnknown', 'inputTokens', 'outputTokens', 'fast', 'medium', 'slow'].includes(field)) return;
        const next = structuredClone(state);
        if (!next.days[day]) return;
        const bucket = ['fast', 'medium', 'slow'].indexOf(field);
        const counter = bucket < 0 ? next.days[day] : next.days[day].latency;
        const key = bucket < 0 ? field : bucket;
        if (!Number.isSafeInteger(counter[key] + value)) return;
        counter[key] += value;
        await persist(next);
      });
      await writes;
    },
    async close() { closed = true; await writes; },
  };
}
