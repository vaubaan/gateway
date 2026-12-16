/**
 * The trees of the plugins of this repository (`plugins/*`), read from their code: what
 * `release-trees.json` must hold. For the script that writes it and the test that checks it;
 * never bundled in the server (it imports every plugin).
 */
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { ServicePlugin } from '@vaubaan/plugin-sdk';

import { treeToJson, type ServiceTreeJson } from './release-trees';
import { serviceTreeOf } from './services';

const PLUGINS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../plugins');

export async function repoReleaseTrees(): Promise<Record<string, ServiceTreeJson>> {
  const out: Record<string, ServiceTreeJson> = {};
  const folders = readdirSync(PLUGINS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
    .map((d) => d.name)
    .sort();
  for (const folder of folders) {
    const module = (await import(
      pathToFileURL(join(PLUGINS_DIR, folder, 'src', 'index.ts')).href
    )) as { default?: ServicePlugin };
    const plugin = module.default;
    if (plugin === undefined) continue;
    out[plugin.id] = treeToJson(serviceTreeOf(plugin));
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}
