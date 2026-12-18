/**
 * The porting table of a ported plugin (lot 7, P780 = C;
 * docs/handbook/plugin-sdk-6-porting.md, "Rights of merged ids"): `porting/action-ids.yaml`
 * beside `src/`, read here and by the one migration of rights of the release, never by a
 * gateway. Goes with the 5.x contract.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ServicePlugin } from '../plugin.ts';
import {
  parsePortingTable,
  PORTING_TABLE_PATH,
  portingTableIssues,
  type PortingTable,
} from '../port-actions.ts';

/**
 * Reads the plugin's porting table and fails on any issue: against its SDK 6 actions and,
 * while the plugin still carries it, every risk id of its SDK 5 catalog.
 */
export function assertPortingTable(pluginDir: string | URL, plugin: ServicePlugin): PortingTable {
  const dir = pluginDir instanceof URL ? pluginDir.pathname : pluginDir;
  const file = join(dir, ...PORTING_TABLE_PATH.split('/'));
  const table = parsePortingTable(readFileSync(file, 'utf8'));
  const formerRiskIds = (plugin.catalog as ServicePlugin['catalog'] | undefined)?.risks.map(
    (risk) => risk.id,
  );
  const issues = portingTableIssues(table, plugin.actions ?? [], plugin.id, formerRiskIds);
  if (issues.length > 0) {
    throw new Error(`${plugin.id}: ${PORTING_TABLE_PATH}:\n  - ${issues.join('\n  - ')}`);
  }
  return table;
}
