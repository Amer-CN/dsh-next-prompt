import { spawnSync } from 'node:child_process';
import { mkdir, copyFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const result = spawnSync('cargo', ['build', '--manifest-path', 'core/Cargo.toml', '--target', 'wasm32-unknown-unknown', '--release', '--offline'], { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
const target = new URL('../dist/next_prompt_core.wasm', import.meta.url);
await copyFile(new URL('../core/target/wasm32-unknown-unknown/release/next_prompt_core.wasm', import.meta.url), target);
console.log(`Built Rust/WASM policy (${(await stat(target)).size} bytes).`);
