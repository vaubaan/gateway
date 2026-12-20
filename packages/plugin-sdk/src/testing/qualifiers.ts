/**
 * The qualifier conversion of a ported plugin whose 5.x catalog qualifies risks (lot 7):
 * `porting/qualifiers.yaml` beside `src/`, checked against the plugin's types and its SDK 5
 * qualifiers, as its `src/risk-catalog.yaml` keeps them. Goes with the 5.x contract.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_SCHEMA, load } from 'js-yaml';

import { CATALOG_FILE_NAME } from '../catalog-path.ts';
import type { ServicePlugin } from '../plugin.ts';
import {
  formerQualifiersOf,
  parseQualifiers,
  QUALIFIERS_PATH,
  qualifiersIssues,
  type Qualifiers,
} from '../qualifiers.ts';

/**
 * Reads the plugin's qualifier conversion and fails on any issue; a plugin that qualifies
 * nothing has no file, and one that qualifies something must have one (no silent fallback to
 * the base id). Returns the conversion, or null when there is none to give.
 */
export function assertQualifiers(
  pluginDir: string | URL,
  plugin: ServicePlugin,
): Qualifiers | null {
  const dir = pluginDir instanceof URL ? pluginDir.pathname : pluginDir;
  const file = join(dir, ...QUALIFIERS_PATH.split('/'));
  const former = formerQualifiersOf({ paths: plugin.paths, catalog: sourceCatalog(dir, plugin) });
  if (!existsSync(file)) {
    if (former.length === 0) return null;
    throw new Error(
      `${plugin.id}: ${QUALIFIERS_PATH}: missing; the SDK 5 declaration qualifies risks with ${former.join(', ')}`,
    );
  }
  const conversion = parseQualifiers(readFileSync(file, 'utf8'));
  const issues = qualifiersIssues(conversion, {
    service: plugin.id,
    resourceTypes: plugin.resourceTypes ?? [],
    formerQualifiers: former,
  });
  if (issues.length > 0) {
    throw new Error(`${plugin.id}: ${QUALIFIERS_PATH}:\n  - ${issues.join('\n  - ')}`);
  }
  return conversion;
}

/**
 * The catalog as the plugin's `src/risk-catalog.yaml` writes it: `definePlugin` builds an SDK 6
 * plugin's catalog without its qualifiers, which the source keeps as the record. The built
 * catalog when there is no such file.
 */
function sourceCatalog(dir: string, plugin: ServicePlugin): unknown {
  const file = join(dir, 'src', CATALOG_FILE_NAME);
  return existsSync(file)
    ? load(readFileSync(file, 'utf8'), { schema: CORE_SCHEMA })
    : plugin.catalog;
}
