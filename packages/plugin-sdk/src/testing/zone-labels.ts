/**
 * The zone conversion of a ported plugin that had recipient or guest zones (lot 7):
 * `porting/zone-labels.yaml` beside `src/`, checked against the plugin's types, actions,
 * porting table and SDK 5 catalog. Goes with the 5.x contract.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ServicePlugin } from '../plugin.ts';
import { parsePortingTable, PORTING_TABLE_PATH } from '../port-actions.ts';
import {
  parseZoneLabels,
  ZONE_LABELS_PATH,
  zoneLabelsIssues,
  type ZoneLabels,
} from '../zone-labels.ts';

/** Reads the plugin's zone conversion and porting table, and fails on any issue. */
export function assertZoneLabels(pluginDir: string | URL, plugin: ServicePlugin): ZoneLabels {
  const dir = pluginDir instanceof URL ? pluginDir.pathname : pluginDir;
  const read = (path: string): string => readFileSync(join(dir, ...path.split('/')), 'utf8');
  const zones = parseZoneLabels(read(ZONE_LABELS_PATH));
  const formerRiskIds = (plugin.catalog as ServicePlugin['catalog'] | undefined)?.risks.map(
    (risk) => risk.id,
  );
  const issues = zoneLabelsIssues(zones, {
    service: plugin.id,
    resourceTypes: plugin.resourceTypes ?? [],
    actions: plugin.actions ?? [],
    table: parsePortingTable(read(PORTING_TABLE_PATH)),
    ...(formerRiskIds === undefined ? {} : { formerRiskIds }),
  });
  if (issues.length > 0) {
    throw new Error(`${plugin.id}: ${ZONE_LABELS_PATH}:\n  - ${issues.join('\n  - ')}`);
  }
  return zones;
}
