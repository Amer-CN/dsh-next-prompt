const PUBLIC_ROOT_GATES = Symbol.for('dsh-next-prompt/root-gates');
const LEGACY_ROOT_GATES = Symbol.for(`${String.fromCharCode(64)}local/dsh-next-prompt/root-gates`);

const linked = new WeakMap();

function linkGates(gates) {
  const unique = [...new Set(gates)].filter(gate => gate && typeof gate === 'object');
  if (unique.length < 2) return unique[0];
  let state = unique.map(gate => linked.get(gate)).find(Boolean);
  if (!state) state = { gates: new Set(), own: new Map() };
  for (const gate of unique) {
    if (state.gates.has(gate)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(gate, 'permit');
    if (descriptor && (!descriptor.configurable || !('value' in descriptor))) return null;
    state.own.set(gate, descriptor?.value ?? gate.permit ?? null);
    Object.defineProperty(gate, 'permit', {
      configurable: false,
      enumerable: true,
      get() {
        const own = state.own.get(this);
        if (own) return own;
        for (const permit of state.own.values()) if (permit) return permit;
        return null;
      },
      set(value) {
        if (value == null) state.own.delete(this);
        else state.own.set(this, value);
      },
    });
    state.gates.add(gate);
    linked.set(gate, state);
  }
  return unique[0];
}

/** Link existing hot-reloaded Host gate objects before the new engine can dispatch. */
export function getRootGate(scope = globalThis, root) {
  if (!root || typeof root !== 'object') throw new TypeError('A Cordis root is required');
  let publicGates = scope[PUBLIC_ROOT_GATES];
  let legacyGates = scope[LEGACY_ROOT_GATES];
  if (!(publicGates instanceof WeakMap)) publicGates = undefined;
  if (!(legacyGates instanceof WeakMap)) legacyGates = undefined;
  const publicGate = publicGates?.get(root);
  const legacyGate = legacyGates?.get(root);
  const gate = publicGate ?? legacyGate ?? { permit: null };
  const linkedGate = linkGates([gate, publicGate, legacyGate]);
  if (!linkedGate) throw new Error('Cannot safely link existing in-flight root gates');
  const sharedMap = publicGates ?? legacyGates ?? new WeakMap();
  publicGates ??= sharedMap;
  legacyGates ??= sharedMap;
  publicGates.set(root, linkedGate);
  legacyGates.set(root, linkedGate);
  scope[PUBLIC_ROOT_GATES] = publicGates;
  scope[LEGACY_ROOT_GATES] = legacyGates;
  return linkedGate;
}
