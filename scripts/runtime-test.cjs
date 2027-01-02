'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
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
  const packageManifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(packageManifest.name, '@amer994/dsh-next-prompt');
  assert.equal(packageManifest.version, '0.1.8');
  assert.ok(packageManifest.dsh.client.inject.includes('@deepseek-ai/dsh-api-gateway'));
  const { readPluginMeta } = hostRequire('@deepseek-ai/dsh-app-boot');
  const { evaluatePluginCompatibility } = hostRequire('@deepseek-ai/dsh-app-boot');
  assert.equal(evaluatePluginCompatibility(packageManifest), undefined);
  const pluginMeta = readPluginMeta(packageManifest.name, pathToFileURL(path.join(root, 'package.json')).href);
  assert.equal(pluginMeta?.title?.en, 'Next Prompt');
  assert.equal(pluginMeta?.title?.zh, '下一句建议');
  assert.equal(pluginMeta?.title?.['zh-cn'], '下一句建议');
  assert.equal(pluginMeta?.error, undefined);
  assert.deepEqual(plugin.inject, ['typert', 'sessions', 'llm', 'storageDomain']);
  assert.equal(typeof plugin.apply, 'function');
  assert.equal(typeof plugin.Config, 'function');
  const defaults = plugin.Config({});
  assert.deepEqual(Object.keys(defaults), []);
  assert.deepEqual(Object.keys(plugin.Config.dict), []);
  assert.equal(defaults.dailyLimit, undefined);
  assert.equal(defaults.provider, undefined);
  assert.equal(defaults.model, undefined);

  const parsed = plugin.Config({
    enabled: true,
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    dailyLimit: 7,
  });
  assert.deepEqual(Object.keys(plugin.Config.dict), []);
  assert.doesNotThrow(() => plugin.Config({ provider: 'legacy-provider', model: 'legacy-model' }));

  const transport = await import(pathToFileURL(path.join(root, 'src/transport.js')));
  assert.equal(transport.PACKAGE, '@amer994/dsh-next-prompt');
  const { Context } = hostRequire('@deepseek-ai/cordis');
  const { TypertRegistry } = hostRequire('@deepseek-ai/dsh-typert-registry');
  const { Storage, UNIT_NAME_RE } = hostRequire('@deepseek-ai/dsh-storage');
  const { JsonStorageBackend } = hostRequire('@deepseek-ai/dsh-storage-json');
  const { DomainFacility } = hostRequire('@deepseek-ai/dsh-storage-domain');
  const { z } = hostRequire('zod');
  const host = await import(pathToFileURL(path.join(root, 'src/host.js')));
  assert.equal(typeof host.createBudgetDomainSpec, 'function');
  const budgetSpec = host.createBudgetDomainSpec(z.custom(() => true));
  assert.equal(budgetSpec.name, 'next_prompt_budget');
  assert.equal(budgetSpec.version, 1);
  assert.equal(budgetSpec.layout, 'single');
  assert.deepEqual(Object.keys(budgetSpec.tables), ['usage']);
  assert.equal(UNIT_NAME_RE.test(budgetSpec.name), true);
  const storageRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dsh-next-prompt-runtime-'));
  const storageCtx = new Context();
  const storage = new Storage(storageCtx);
  const backend = new JsonStorageBackend(storageRoot);
  const unregister = storage.backend.register('json', backend);
  const facility = new DomainFacility(storageCtx, { backend: 'json' });
  try {
    let domain = await facility.open(budgetSpec);
    assert.equal(domain.table('usage').get('ledger'), undefined);
    const savedBudget = { version: 1, days: {} };
    await domain.table('usage').put('ledger', savedBudget);
    assert.deepEqual(domain.table('usage').get('ledger'), savedBudget);
    await domain.close();
    domain = await facility.open(budgetSpec);
    assert.deepEqual(domain.table('usage').get('ledger'), savedBudget);
    await domain.close();
  } finally {
    await facility.closeAll();
    unregister();
    await backend.close();
    await fs.promises.rm(storageRoot, { recursive: true, force: true });
  }
  const ctx = new Context();
  new TypertRegistry(ctx);
  const disposer = ctx.typert.register(transport.hostContribution);
  assert.ok(ctx.typert.getPackage(transport.PACKAGE, 'host'));
  assert.deepEqual(ctx.typert.local.list().map(item => item.method), [
    'follow', 'start', 'invalidate', 'metric', 'skip', 'summary',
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
  assert.deepEqual(Array.from(client.inject), ['slots', 'remote', 'locale']);
  assert.equal(typeof client.apply, 'function');

  const clientContext = new Context();
  const registeredSlots = [];
  const mountedContributions = [];
  clientContext.reflect.provide('slots', {
    inject(name, create) {
      const unregister = create();
      return async () => { if (typeof unregister === 'function') await unregister(); };
    },
    register(options, occupant) {
      registeredSlots.push({ name: options.name, key: options.key ?? options.id });
      return () => {};
    },
  });
  clientContext.reflect.provide('remote', {
    async $mount(contribution) {
      assert.equal(contribution.package, packageManifest.name);
      mountedContributions.push(contribution);
      return async () => {};
    },
  });
  clientContext.reflect.provide('locale', {
    getSnapshot: () => ({ active: 'en' }),
    subscribe: () => () => {},
    register: () => () => {},
    bind: () => key => key,
  });
  const clientFiber = clientContext.plugin(client);
  try {
    for (let attempt = 0; attempt < 40 && clientFiber.state !== 2 && clientFiber.state !== 3; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.equal(clientFiber.state, 2, 'the Client fibre activates when DSH supplies its documented remote service');
    assert.equal(mountedContributions.length, 1);
    assert.deepEqual(registeredSlots.sort((left, right) => left.name.localeCompare(right.name)), [
      { name: 'conversation.input.overlay', key: 'next-prompt' },
      { name: 'plugins.row.config', key: '@amer994/dsh-next-prompt#next-prompt' },
    ]);
  } finally {
    await clientFiber.dispose();
  }

    console.log('runtime-test: isolated entry, retired Config, Typert skip/summary, diagnostics row and overlay lifecycle passed');
  })().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
