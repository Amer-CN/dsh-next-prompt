const PUBLIC_ROOT_GATES = Symbol.for('dsh-next-prompt/root-gates');
const LEGACY_ROOT_GATES = Symbol.for(`${String.fromCharCode(64)}local/dsh-next-prompt/root-gates`);

/** Keep hot-reloaded pre-public and public plugin instances on one in-flight gate. */
export function getRootGates(scope = globalThis) {
  const rootGates = scope[PUBLIC_ROOT_GATES] ?? scope[LEGACY_ROOT_GATES] ?? new WeakMap();
  scope[PUBLIC_ROOT_GATES] = rootGates;
  scope[LEGACY_ROOT_GATES] = rootGates;
  return rootGates;
}
