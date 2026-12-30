import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const host = await import('../src/host.js').catch(() => null);
const runtime = await import('../src/runtime.js');

test('single direct model stream has no tools or history and rejects reasoning/tool/incomplete streams', async () => {
  assert.ok(host, 'Host adapter not implemented');
  for (const kind of ['normal', 'reasoning', 'tool', 'incomplete', 'overlong']) {
    let calls = 0;
    const llm = { prepareCall: async (config, signal, configure) => {
      assert.equal(config.provider, 'deepseek-official');
      assert.equal(config.maxTokens, 256);
      assert.equal(signal.aborted, false);
      const resolved = configure?.(config, { provider: config.provider, id: config.model, reasoning: { efforts: [{ id: 'off' }] } }) ?? config;
      return { config: resolved, stream: async function* (options) {
        calls++;
        assert.equal(options.tools, undefined);
        assert.equal(options.messages.length, 1);
        if (kind === 'reasoning') yield { type: 'reasoning-delta', text: 'hidden' };
        if (kind === 'tool') yield { type: 'tool-call-delta', name: 'exec' };
        yield { type: 'text-delta', text: kind === 'overlong' ? 'a'.repeat(2049) : '["检查测试"]' };
        yield { type: 'usage', usage: { inputTokens: 4, outputTokens: 7, cacheReadTokens: 3 } };
        if (kind !== 'incomplete') yield { type: 'finish', reason: { kind: 'stop' } };
      } };
    } };
    const out = await host.createGenerator(llm)({ provider: 'deepseek-official', model: 'deepseek-flash', maxTokens: 256,
      signal: new AbortController().signal, messages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'data' }] });
    assert.equal(calls, 1);
    assert.equal(out.complete, kind === 'normal', kind);
    if (kind === 'normal') assert.deepEqual(out.usage, { inputTokens: 7, outputTokens: 7 });
  }
});

test('host route guard refuses unsupported routes before even preparing a call', async () => {
  assert.ok(host, 'Host adapter not implemented');
  let called = 0;
  const generate = host.createGenerator({ prepareCall() { called++; throw Error('must not run'); } });
  for (const provider of ['automatic', '', 'other-provider']) {
    await assert.rejects(() => generate({ provider, model: 'deepseek-flash', signal: new AbortController().signal }));
  }
  assert.equal(called, 0);
});

test('volatile Host config fields expose their live values through one safe reader', async () => {
  assert.ok(host, 'Host adapter not implemented');
  const config = { enabled: { get: () => true }, provider: { get: () => 'deepseek-official' }, model: { get: () => 'deepseek-flash' }, dailyLimit: { get: () => 7 } };
  assert.deepEqual(host.readConfig(config), { enabled: true, provider: 'deepseek-official', model: 'deepseek-flash', dailyLimit: 7 });
});

test('host dependency anchor falls back to the Desktop Host installation argument', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-next-prompt-anchor-'));
  const anchor = join(root, 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
  try {
    await writeFile(join(root, 'package.json'), '{}', 'utf8');
    await mkdir(join(root, 'node_modules', '@deepseek-ai', 'dsh'), { recursive: true });
    await writeFile(anchor, '{}', 'utf8');
    assert.equal(runtime.resolveHostPackageAnchor({}, ['electron', 'desktop-host', root]), anchor);
    assert.equal(runtime.resolveHostPackageAnchor({ DSH_INSTALL_DIR: root }, ['electron', 'desktop-host', 'ignored']), join(root, 'package.json'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
