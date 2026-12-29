import assert from 'node:assert/strict';
import test from 'node:test';
import { getRootGates } from '../src/root-gate.js';

const legacyKey = Symbol.for(['@local', 'dsh-next-prompt', 'root-gates'].join('/'));
const publicKey = Symbol.for('dsh-next-prompt/root-gates');

test('public root gate reuses and aliases the legacy namespace during migration', () => {
  const legacy = new WeakMap();
  const root = {};
  const gate = { permit: { inFlight: true } };
  legacy.set(root, gate);
  const scope = { [legacyKey]: legacy };

  const migrated = getRootGates(scope);

  assert.equal(migrated, legacy);
  assert.equal(scope[publicKey], legacy);
  assert.equal(getRootGates(scope).get(root), gate);
});

test('legacy namespace is also pointed at an already-created public gate', () => {
  const publicGates = new WeakMap();
  const scope = { [publicKey]: publicGates };

  assert.equal(getRootGates(scope), publicGates);
  assert.equal(scope[legacyKey], publicGates);
});
