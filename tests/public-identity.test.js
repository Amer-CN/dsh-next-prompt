import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { hostContribution } from '../src/transport.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const publicName = '@amer994/dsh-next-prompt';

test('the scoped npm package and Cordis install patch resolve one public host name', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, publicName);
  assert.equal(pkg.version, '0.1.7');
  assert.notEqual(pkg.private, true);
  assert.equal(pkg.publishConfig.access, 'public');
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-api-gateway', '@deepseek-ai/dsh-client-ui-conversation']);
  const target = read(pkg.dsh.bundle.patch).match(/^\s+name:\s*['"]?([^'"\s]+)['"]?\s*$/m);
  assert.equal(target?.[1], publicName);
  assert.doesNotMatch(read(pkg.dsh.bundle.patch), /enabled\s*:/);
  assert.equal(hostContribution.package, publicName);
  assert.ok(hostContribution.invocations.every(item => item.id.startsWith(`${publicName}#nextPrompt/`)));
  assert.match(read('client.js'), new RegExp(`id: ["']${publicName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`));
  assert.match(read('src/root-gate.js'), /Symbol\.for\(['"]dsh-next-prompt\/root-gates['"]\)/);
});

test('the built-in Chinese metadata uses the DSH zh locale id', () => {
  const pkg = JSON.parse(read('package.json'));
  const zh = JSON.parse(read('locale/zh.json'));
  const zhCN = JSON.parse(read('locale/zh-CN.json'));
  assert.equal(zh.meta.title, '下一句建议');
  assert.equal(typeof zh.meta.description, 'string');
  assert.equal(zh.meta.detail, 'docs/DETAIL.md');
  assert.equal(zhCN.meta.title, '下一句建议');
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json');
  assert.ok(pkg.files.includes('locale/*.json'));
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
    locale: {
      register() { return () => {}; },
      bind() { return key => key; },
    },
    slots: { inject() {} },
  });
  await Promise.all(pending);
  assert.equal(mounted?.package, publicName);
  assert.equal(hostContribution.package, publicName);
  const hostIds = hostContribution.invocations.map(item => item.id);
  assert.deepEqual(Array.from(mounted.descriptors, item => item.id), hostIds);
  assert.ok(hostIds.length > 0 && hostIds.every(id => id.startsWith(`${publicName}#nextPrompt/`)));
  assert.doesNotMatch(read('client.js'), /plugins\.row\.config|nextPromptSettings/);
});

test('shipped runtime and builder contain no development-only package namespace', () => {
  const developmentName = '@local/dsh-next-prompt';
  for (const file of ['package.json', 'cordis.patch.yml', 'index.js', 'src/transport.js', 'scripts/build.mjs', 'scripts/runtime-test.cjs', 'client.js']) {
    assert.equal(read(file).includes(developmentName), false, file);
  }
  assert.match(read('src/root-gate.js'), /Symbol\.for\(['"]dsh-next-prompt\/root-gates['"]\)/);
});
