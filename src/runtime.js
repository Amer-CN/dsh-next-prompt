import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const local = createRequire(import.meta.url);

/** Resolve the package.json used as the DSH installation module anchor. */
export function resolveHostPackageAnchor(env = process.env, argv = process.argv) {
  const envRoot = typeof env?.DSH_INSTALL_DIR === 'string' && env.DSH_INSTALL_DIR.length
    ? join(resolve(env.DSH_INSTALL_DIR), 'package.json') : undefined;
  if (envRoot && existsSync(envRoot)) return envRoot;
  const desktopRoot = typeof argv?.[2] === 'string' && argv[2].length
    ? join(resolve(argv[2]), 'node_modules', '@deepseek-ai', 'dsh', 'package.json') : undefined;
  return desktopRoot && existsSync(desktopRoot) ? desktopRoot : undefined;
}

/** Prefer ordinary peers; packaged Electron exposes the installation anchor to child plugins. */
export function hostRequire(specifier) {
  try { return local(specifier); } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    const anchor = resolveHostPackageAnchor();
    if (!anchor) throw Error('DSH installation anchor is unavailable');
    const fromHost = createRequire(pathToFileURL(anchor));
    return fromHost(specifier);
  }
}
