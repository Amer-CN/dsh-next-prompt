import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { hostContribution } from '../src/transport.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const publicName = 'dsh-next-prompt';

test('the Git package and Cordis install patch resolve the public host name', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, publicName);
  assert.notEqual(pkg.private, true);
  const target = read(pkg.dsh.bundle.patch).match(/^\s+name:\s*['"]?([^'"\s]+)['"]?\s*$/m);
  assert.equal(target?.[1], publicName);
});

test('the shipped Client loads and mounts the same public Typert descriptors as the Host', async () => {
  let loaded;
  runInNewContext(read('client.js'), { window: { __ModuleLoader__: { load(record) { loaded = record; } } } });
  assert.equal(loaded?.id, publicName);
  const pending = [];
  let mounted;
  const client = loaded.factory(() => ({}));
  client.apply({
    effect(run) { pending.push(run()); },
    remote: { $mount(value) { mounted = value; return () => {}; } },
    slots: { inject() {} },
  });
  await Promise.all(pending);
  assert.equal(mounted?.package, publicName);
  assert.equal(hostContribution.package, publicName);
  const hostIds = hostContribution.invocations.map(item => item.id);
  assert.deepEqual(Array.from(mounted.descriptors, item => item.id), hostIds);
  assert.ok(hostIds.length > 0 && hostIds.every(id => id.startsWith(`${publicName}#nextPrompt/`)));
});

test('shipped runtime and builder contain no development-only package namespace', () => {
  const developmentName = `@local/${publicName}`;
  for (const file of ['package.json', 'cordis.patch.yml', 'index.js', 'src/transport.js', 'scripts/build.mjs', 'scripts/runtime-test.cjs', 'client.js']) {
    assert.equal(read(file).includes(developmentName), false, file);
  }
  assert.match(read('src/root-gate.js'), /Symbol\.for\(['"]dsh-next-prompt\/root-gates['"]\)/);
});
