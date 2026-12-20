/**
 * The qualifier conversion of a ported plugin whose 5.x catalog qualifies risks (lot 7):
 * `porting/qualifiers.yaml` beside `src/`, checked against the plugin's types and its SDK 5
 * qualifiers. Goes with the 5.x contract.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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
  const former = formerQualifiersOf(plugin);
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
