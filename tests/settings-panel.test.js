import assert from 'node:assert/strict';
import test from 'node:test';
import { createSettingsPanel } from '../src/settings-panel.js';

function createReactHarness() {
  const hooks = [];
  let index = 0;
  const React = {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children }; },
    useState(initial) {
      const slot = index++;
      hooks[slot] ??= typeof initial === 'function' ? initial() : initial;
      return [hooks[slot], next => { hooks[slot] = typeof next === 'function' ? next(hooks[slot]) : next; }];
    },
  };
  const render = Component => props => { index = 0; return Component(props); };
  return { React, render };
}

function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined;
  if (predicate(node)) return node;
  for (const child of node.children ?? []) {
    const found = find(child, predicate);
    if (found) return found;
  }
  return undefined;
}

test('settings page reflects default-off and writes enabled with the ConfigForm revision', async () => {
  const { React, render } = createReactHarness();
  const calls = [];
  const form = {
    state: { status: 'ready', value: { enabled: false }, revision: 17, writable: true },
    async mutate(ops, revision) { calls.push({ ops, revision }); return true; },
  };
  const Component = render(createSettingsPanel(React, key => key));
  let tree = Component({ view: 'page', form });
  const input = find(tree, node => node.type === 'input');
  assert.equal(input.props.type, 'checkbox');
  assert.equal(input.props.checked, false);
  assert.equal(input.props.disabled, false);
  await input.props.onChange({ currentTarget: { checked: true } });
  assert.deepEqual(calls, [{
    ops: [{ op: 'set', path: ['enabled'], value: true }],
    revision: 17,
  }]);
  tree = Component({ view: 'page', form: { ...form, state: { ...form.state, value: { enabled: true }, revision: 18 } } });
  const enabledInput = find(tree, node => node.type === 'input');
  assert.equal(enabledInput.props.checked, true);
  await enabledInput.props.onChange({ currentTarget: { checked: false } });
  assert.deepEqual(calls[1], {
    ops: [{ op: 'set', path: ['enabled'], value: false }],
    revision: 18,
  });
});

test('settings page disables writes when the Host ConfigForm is read-only', async () => {
  const { React, render } = createReactHarness();
  let calls = 0;
  const form = {
    state: { status: 'ready', value: { enabled: false }, revision: 4, writable: false },
    async mutate() { calls++; return true; },
  };
  const Component = render(createSettingsPanel(React, key => key));
  const input = find(Component({ view: 'page', form }), node => node.type === 'input');
  assert.equal(input.props.disabled, true);
  await input.props.onChange({ currentTarget: { checked: true } });
  assert.equal(calls, 0);
});

test('settings page explains why an absent Host ConfigForm cannot be edited', () => {
  const { React, render } = createReactHarness();
  const Component = render(createSettingsPanel(React, key => key));
  for (const form of [undefined, { state: { status: 'future-state', writable: true }, mutate() {} },
    { state: { status: 'ready', writable: true }, mutate() {} }]) {
    const tree = Component({ view: 'page', form });
    assert.equal(find(tree, node => node.type === 'input').props.disabled, true);
    assert.equal(find(tree, node => node.props.role === 'status')?.children[0], 'unavailable');
  }
});

test('settings page reports a rejected ConfigForm write', async () => {
  const { React, render } = createReactHarness();
  const form = {
    state: { status: 'ready', value: { enabled: false }, revision: 5, writable: true },
    async mutate() { return false; },
  };
  const Component = render(createSettingsPanel(React, key => key));
  let tree = Component({ view: 'page', form });
  const input = find(tree, node => node.type === 'input');
  await input.props.onChange({ currentTarget: { checked: true } });
  tree = Component({ view: 'page', form });
  assert.equal(find(tree, node => node.props.role === 'alert')?.children[0], 'saveFailed');
});

test('settings page says the outcome is unconfirmed when the write response is lost', async () => {
  const { React, render } = createReactHarness();
  const form = {
    state: { status: 'ready', value: { enabled: false }, revision: 6, writable: true },
    async mutate() { throw new Error('connection lost before the response'); },
  };
  const Component = render(createSettingsPanel(React, key => key));
  const input = find(Component({ view: 'page', form }), node => node.type === 'input');
  await input.props.onChange({ currentTarget: { checked: true } });
  const tree = Component({ view: 'page', form });
  assert.equal(find(tree, node => node.props.role === 'alert')?.children[0], 'saveUnconfirmed');
});

test('settings page confirms a ConfigForm write that the Host accepts', async () => {
  const { React, render } = createReactHarness();
  const form = {
    state: { status: 'ready', value: { enabled: false }, revision: 9, writable: true },
    async mutate() { return true; },
  };
  const Component = render(createSettingsPanel(React, key => key));
  const input = find(Component({ view: 'page', form }), node => node.type === 'input');
  await input.props.onChange({ currentTarget: { checked: true } });
  const tree = Component({ view: 'page', form });
  assert.equal(find(tree, node => node.props.role === 'status' && node.children[0] === 'saved')?.children[0], 'saved');
});
