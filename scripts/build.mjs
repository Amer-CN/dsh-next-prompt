import { spawnSync } from 'node:child_process';
import { mkdir, copyFile, stat, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PACKAGE } from '../src/transport.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const result = spawnSync('cargo', ['build', '--manifest-path', 'core/Cargo.toml', '--target', 'wasm32-unknown-unknown', '--release', '--offline'], { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
const target = new URL('../dist/next_prompt_core.wasm', import.meta.url);
await copyFile(new URL('../core/target/wasm32-unknown-unknown/release/next_prompt_core.wasm', import.meta.url), target);
console.log(`Built Rust/WASM policy (${(await stat(target)).size} bytes).`);
const stripExports = source => source
  .replaceAll('export const ', 'const ')
  .replaceAll('export function ', 'function ')
  .replaceAll('export async function ', 'async function ');
const bundle = [
  'window.__ModuleLoader__.load({',
  `  id: ${JSON.stringify(PACKAGE)},`,
  '  factory(require) {',
  "    const React = require('react');",
  stripExports(await readFile(new URL('../src/transport.js', import.meta.url), 'utf8')),
  stripExports(await readFile(new URL('../src/composer.js', import.meta.url), 'utf8')),
  stripExports(await readFile(new URL('../src/settings-panel.js', import.meta.url), 'utf8')),
  await readFile(new URL('../src/client-entry.js', import.meta.url), 'utf8'),
  '    return { inject: [\'slots\', \'locale\', \'@deepseek-ai/dsh-api-gateway\'], apply(ctx) { installNextPromptClient(ctx, React); } };',
  '  },',
  '});',
].join('\n');
await writeFile(new URL('../client.js', import.meta.url), bundle, 'utf8');
console.log(`Built Client bundle (${Buffer.byteLength(bundle)} bytes).`);
