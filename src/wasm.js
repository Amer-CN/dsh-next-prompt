import { readFile } from 'node:fs/promises';

export async function loadCore(bytes) {
  const buffer = bytes ?? await readFile(new URL('../dist/next_prompt_core.wasm', import.meta.url));
  const { instance } = await WebAssembly.instantiate(buffer, {});
  const api = instance.exports;
  const encoder = new TextEncoder();
  const textCheck = (text, candidate) => {
    if (typeof text !== 'string' || text.length > 16_384) return false;
    const data = encoder.encode(text);
    if (!data.length || data.length > 16_384) return false;
    const ptr = api.np_alloc(data.length);
    if (!ptr) return false;
    try {
      new Uint8Array(api.memory.buffer, ptr, data.length).set(data);
      return api.np_text(ptr, data.length, candidate ? 1 : 0) === 1;
    } finally { api.np_release(ptr, data.length); }
  };
  return Object.freeze({
    eligible: (flags, age, used, limit) => [flags, age, used, limit].every(Number.isSafeInteger)
      && Math.min(flags, age, used, limit) >= 0 && Math.max(flags, age, used, limit) <= 0xffff_ffff
      && api.np_eligible(flags, age, used, limit) === 1,
    contextSafe: text => textCheck(text, false),
    candidateSafe: text => textCheck(text, true),
  });
}
