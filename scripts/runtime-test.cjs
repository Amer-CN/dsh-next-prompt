'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

const launchedByDshNode = Boolean(process.env.DSH_NODE_EXECUTABLE)
  && path.resolve(process.execPath) === path.resolve(process.env.DSH_NODE_EXECUTABLE);
const ready = launchedByDshNode && process.env.ELECTRON_RUN_AS_NODE === '1' && Boolean(process.env.DSH_INSTALL_DIR);
if (!ready && process.env.NODE_TEST_CONTEXT !== undefined) {
  console.log('runtime-test: skipped under ordinary Node test discovery; run with DSH_NODE_EXECUTABLE and ELECTRON_RUN_AS_NODE=1');
} else if (!ready) {
  throw new Error('Run this isolated test with ELECTRON_RUN_AS_NODE=1, DSH_INSTALL_DIR and DSH_NODE_EXECUTABLE.');
} else {
  const root = path.resolve(__dirname, '..');
  const hostRequire = createRequire(path.join(process.env.DSH_INSTALL_DIR, 'package.json'));

  (async () => {
  const plugin = await import(pathToFileURL(path.join(root, 'index.js')));
  assert.deepEqual(plugin.inject, ['typert', 'sessions', 'llm', 'storageDomain']);
  assert.equal(typeof plugin.apply, 'function');
  assert.equal(typeof plugin.Config, 'function');

  const parsed = plugin.Config({
    enabled: true,
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    dailyLimit: 7,
  });
  assert.equal(parsed.enabled.get(), true);
  assert.equal(parsed.provider.get(), 'deepseek-official');
  assert.equal(parsed.model.get(), 'deepseek-flash');
  assert.equal(parsed.dailyLimit.get(), 7);
  assert.throws(() => plugin.Config({ provider: 'not-a-provider' }));

  const transport = await import(pathToFileURL(path.join(root, 'src/transport.js')));
  assert.equal(transport.PACKAGE, 'dsh-next-prompt');
  const { Context } = hostRequire('@deepseek-ai/cordis');
  const { TypertRegistry } = hostRequire('@deepseek-ai/dsh-typert-registry');
  const ctx = new Context();
  new TypertRegistry(ctx);
  const disposer = ctx.typert.register(transport.hostContribution);
  assert.ok(ctx.typert.getPackage(transport.PACKAGE, 'host'));
  assert.deepEqual(ctx.typert.local.list().map(item => item.method), [
    'follow', 'start', 'invalidate', 'metric', 'summary',
  ]);
  await disposer();
  assert.equal(ctx.typert.getPackage(transport.PACKAGE, 'host'), undefined);
  assert.equal(ctx.typert.local.list().length, 0);

  const clientSource = fs.readFileSync(path.join(root, 'client.js'), 'utf8');
  assert.doesNotMatch(clientSource, /\b(?:import|require)\s*\(\s*['"]node:/);
  assert.doesNotMatch(clientSource, /from\s*['"]node:/);
  let loaded;
  const sandbox = {
    window: { __ModuleLoader__: { load(record) { loaded = record; } } },
    console,
    globalThis: null,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(clientSource, sandbox, { filename: path.join(root, 'client.js') });
  assert.equal(loaded?.id, transport.PACKAGE);
  const client = loaded.factory(specifier => {
    assert.equal(specifier, 'react');
    return {};
  });
  assert.deepEqual(Array.from(client.inject), ['slots', '@deepseek-ai/dsh-api-gateway']);
  assert.equal(typeof client.apply, 'function');

    console.log('runtime-test: isolated entry, Config, Typert register/withdraw, and Client loader passed');
  })().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
