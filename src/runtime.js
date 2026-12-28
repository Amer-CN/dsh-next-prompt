import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const local = createRequire(import.meta.url);
/** Prefer ordinary peers; packaged Electron exposes the installation anchor to child plugins. */
export function hostRequire(specifier) {
  try { return local(specifier); } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    if (!process.env.DSH_INSTALL_DIR) throw Error('DSH installation anchor is unavailable');
    const fromHost = createRequire(pathToFileURL(join(resolve(process.env.DSH_INSTALL_DIR), 'package.json')));
    return fromHost(specifier);
  }
}
