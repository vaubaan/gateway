/**
 * The inputs of migration 0083 as the plugins of this repository give them today (`plugins/*`:
 * their code, `src/risk-catalog.yaml` and `porting/*.yaml`). For the script that freezes them
 * beside the migration and for the test that checks the frozen copy still equals them; never
 * bundled in the server (it imports every plugin). Goes, with that test, when `porting/` goes
 * or at the release's tag, whichever comes first (docs/handbook/gateway-release-and-migration.md,
 * "R3").
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  parsePortingTable,
  parseQualifiers,
  parseZoneLabels,
  TOMBE,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import { parse } from 'yaml';

import type { Migration0083Inputs, PluginInputs } from './inputs';

const PLUGINS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../plugins');

const sorted = <T>(record: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));

function text(folder: string, file: string): string | null {
  const path = join(PLUGINS_DIR, folder, file);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

function ids5Of(folder: string): string[] {
  const catalog = text(folder, 'src/risk-catalog.yaml');
  if (catalog === null) return [];
  const doc = parse(catalog) as { risks?: { id?: unknown }[] };
  return (doc.risks ?? [])
    .map((risk) => risk.id)
    .filter((id): id is string => typeof id === 'string')
    .sort();
}

function formerLevelsOf(folder: string): Record<string, string> {
  const types = text(folder, 'porting/types.yaml');
  if (types === null) return {};
  const doc = parse(types) as { former_levels?: Record<string, unknown> };
  const out: Record<string, string> = {};
  for (const [from, to] of Object.entries(doc.former_levels ?? {})) {
    if (typeof to !== 'string') throw new Error(`${folder}: porting/types.yaml: ${from}`);
    out[from] = to;
  }
  return sorted(out);
}

export function pluginInputsOf(plugin: ServicePlugin, folder: string): PluginInputs {
  if (plugin.resourceTypes === undefined || plugin.actions === undefined) {
    throw new Error(`${plugin.id}: not an SDK 6 plugin`);
  }
  const table = text(folder, 'porting/action-ids.yaml');
  const porting = table === null ? null : parsePortingTable(table);
  const zones = text(folder, 'porting/zone-labels.yaml');
  const qualifiers = text(folder, 'porting/qualifiers.yaml');
  return {
    types: plugin.resourceTypes.map((type) => ({
      id: type.id,
      parent: type.parent ?? null,
      underParent: type.refUnderParent === true,
      correspondent: type.correspondent === true,
    })),
    actions: sorted(Object.fromEntries(plugin.actions.map((a) => [a.id, a.type]))),
    ids5: ids5Of(folder),
    formerIds: sorted(
      Object.fromEntries(
        Object.entries(porting?.formerIds ?? {}).map(([from, to]) => [
          from,
          to === TOMBE ? null : to,
        ]),
      ),
    ),
    mostPermissive: sorted({ ...(porting?.mostPermissive ?? {}) }),
    grantWith: sorted({ ...(porting?.grantWith ?? {}) }),
    zones: (zones === null ? [] : parseZoneLabels(zones).labels).map((zone) => ({
      label: zone.label,
      type: zone.type,
      source: zone.source,
      key: zone.key,
      action: zone.action,
      field: zone.field,
      formerIds: [...zone.formerIds],
    })),
    qualifiers: (qualifiers === null ? [] : parseQualifiers(qualifiers).qualifiers).map((q) => ({
      qualifier: q.qualifier,
      label: q.label,
      type: q.type,
      field: q.field,
      value: q.value,
    })),
    formerLevels: formerLevelsOf(folder),
    grant5: [...plugin.paths.grant],
  };
}

/** The inputs of every plugin of the repository, read from their code and files today. */
export async function liveInputs(): Promise<Migration0083Inputs> {
  const plugins: Record<string, PluginInputs> = {};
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
    plugins[plugin.id] = pluginInputsOf(plugin, folder);
  }
  return { plugins: sorted(plugins) };
}
