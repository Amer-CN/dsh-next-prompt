import assert from 'node:assert/strict';
import test from 'node:test';
import { getRootGate } from '../src/root-gate.js';

const legacyKey = Symbol.for(['@local', 'dsh-next-prompt', 'root-gates'].join('/'));
const publicKey = Symbol.for('dsh-next-prompt/root-gates');

test('public root gate reuses and aliases the legacy namespace during migration', () => {
  const legacy = new WeakMap();
  const root = {};
  const gate = { permit: { inFlight: true } };
  legacy.set(root, gate);
  const scope = { [legacyKey]: legacy };

  const migrated = getRootGate(scope, root);

  assert.equal(migrated, gate);
  assert.equal(legacy.get(root), gate);
  assert.equal(scope[publicKey], legacy);
  assert.equal(getRootGate(scope, root), gate);
});

test('legacy namespace is also pointed at an already-created public gate', () => {
  const publicGates = new WeakMap();
  const scope = { [publicKey]: publicGates };

  const root = {};
  const gate = getRootGate(scope, root);
  assert.equal(gate, publicGates.get(root));
  assert.equal(scope[legacyKey], publicGates);
});

test('separate legacy and v0.1.0 gates remain mutually exclusive after migration', () => {
  const legacy = new WeakMap();
  const publicGates = new WeakMap();
  const root = {};
  const oldGate = { permit: { request: 'unabortable legacy request' } };
  const v010Gate = { permit: { request: 'unabortable v0.1.0 request' } };
  legacy.set(root, oldGate);
  publicGates.set(root, v010Gate);
  const scope = { [legacyKey]: legacy, [publicKey]: publicGates };

  const migrated = getRootGate(scope, root);

  assert.equal(migrated, v010Gate);
  assert.ok(migrated.permit);
  assert.equal(legacy.get(root), migrated);
  assert.equal(publicGates.get(root), migrated);

  oldGate.permit = null;
  assert.ok(migrated.permit, 'the v0.1.0 request must still block while in flight');
  v010Gate.permit = null;
  assert.equal(migrated.permit, null);

  const next = { request: 'new public request' };
  migrated.permit = next;
  assert.equal(oldGate.permit, next);
  assert.equal(v010Gate.permit, next);
});
