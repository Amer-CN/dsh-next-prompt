const DAY = /^\d{4}-\d{2}-\d{2}$/;
const emptyDay = () => ({ dispatched: 0, shown: 0, accepted: 0, dismissed: 0, expired: 0, usageUnknown: 0, inputTokens: 0, outputTokens: 0, latency: [0, 0, 0] });

export async function createBudget(store, now) {
  let state;
  let available = true;
  try {
    state = await store.read();
    if (state === undefined) state = { version: 1, days: {} };
    if (state?.version !== 1 || !state.days || Array.isArray(state.days) || Object.keys(state.days).length > 31) throw Error('Invalid quota');
    for (const [day, row] of Object.entries(state.days)) {
      if (!DAY.test(day) || !row || !Number.isInteger(row.dispatched) || row.dispatched < 0 || row.dispatched > 20) throw Error('Invalid quota');
      for (const field of Object.keys(emptyDay())) {
        if (field === 'latency') {
          if (!Array.isArray(row[field]) || row[field].length !== 3 || row[field].some(x => !Number.isSafeInteger(x) || x < 0)) throw Error('Invalid quota');
        } else if (!Number.isSafeInteger(row[field]) || row[field] < 0) throw Error('Invalid quota');
      }
      if (Object.keys(row).some(k => !(k in emptyDay()))) throw Error('Unexpected stored field');
    }
    if (Object.keys(state).some(k => !['version', 'days'].includes(k))) throw Error('Unexpected stored field');
    state = structuredClone(state);
  } catch { state = { version: 1, days: {} }; available = false; }
  let writes = Promise.resolve();
  const dayKey = () => new Date(now()).toISOString().slice(0, 10);
  const row = () => state.days[dayKey()] ?? emptyDay();
  const persist = async next => {
    try { await store.write(structuredClone(next)); state = next; return true; }
    catch { available = false; return false; }
  };
  return {
    snapshot() { return { available, day: dayKey(), ...structuredClone(row()), costKnown: false }; },
    async reserve(limit) {
      let ok = false;
      writes = writes.then(async () => {
        if (!available || !Number.isInteger(limit) || limit < 1 || limit > 20) return;
        const day = dayKey();
        if (Object.keys(state.days).some(key => key > day) || row().dispatched >= limit) return;
        const next = structuredClone(state);
        next.days[day] ??= emptyDay();
        next.days[day].dispatched++;
        for (const old of Object.keys(next.days).sort().slice(0, -30)) delete next.days[old];
        ok = await persist(next);
      });
      await writes;
      return ok;
    },
    async record(field, value = 1) {
      writes = writes.then(async () => {
        if (!available || !Number.isSafeInteger(value) || value < 0 || !['shown', 'accepted', 'dismissed', 'expired', 'usageUnknown', 'inputTokens', 'outputTokens', 'fast', 'medium', 'slow'].includes(field)) return;
        const next = structuredClone(state);
        const day = dayKey();
        if (!next.days[day]) return;
        const bucket = ['fast', 'medium', 'slow'].indexOf(field);
        if (bucket >= 0) next.days[day].latency[bucket] += value;
        else next.days[day][field] += value;
        await persist(next);
      });
      await writes;
    },
  };
}
