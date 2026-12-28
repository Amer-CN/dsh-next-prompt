import { hostRequire } from './src/runtime.js';
import { createHostPlugin } from './src/host.js';
const { TypertRemoteService } = hostRequire('@deepseek-ai/dsh-typert-protocol');
const schemastery = hostRequire('@deepseek-ai/schemastery');
const { z } = hostRequire('zod');
const { Context } = hostRequire('@deepseek-ai/cordis');
// A real provider ignoring abort must also block a newly hot-reloaded instance in this process.
const rootGates = globalThis[Symbol.for('@local/dsh-next-prompt/root-gates')] ??= new WeakMap();
export const Config = createHostPlugin({ TypertRemoteService, Schema: schemastery.default ?? schemastery, z }).Config;
export const inject = ['typert', 'sessions', 'llm', 'storageDomain'];
export function apply(ctx, config) {
  const root = ctx[Context.root];
  let gate = rootGates.get(root);
  if (!gate) { gate = { permit: null }; rootGates.set(root, gate); }
  return createHostPlugin({ TypertRemoteService, Schema: schemastery.default ?? schemastery, z, gate }).apply(ctx, config);
}
