/**
 * How the `cloudflare-dns` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/cloudflare-dns.md.
 *
 * Pure. A call is first read by `readCloudflareDnsCall` (`resolveZoneResource`, the record id,
 * the undeclared arguments): what it refuses is declined here with the same sentence.
 * Then `list_zones` is one part on the account, the root; every other call is parts on its
 * zone, as the 5.x patterns co-matched them:
 *
 * - every read of a zone carries `read-zone-metadata`, the baseline its records and its zone
 *   file assume;
 * - every record change carries `record-write`; a deletion adds `record-delete`, and a change
 *   of the apex, a wildcard, MX or NS (or one whose type and name are not given) adds
 *   `critical-record-write`.
 */

import {
  declinedOf,
  type Part,
  type PartsAccount,
  type PartsOutcome,
  type Resource,
  ROOT_UNKNOWN,
  rootResourceOf,
} from '@vaubaan/plugin-sdk';

import { readCloudflareDnsCall } from './call.ts';
import { ACCOUNT_TYPE, SERVICE_ID, TOOL, ZONE_TYPE } from './identity.ts';
import { cloudflareDnsResourceTypes } from './resource-types.ts';
import { recordSensitivity, resolveZoneResource, zoneNameOf } from './resources.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readZoneList: a('read-zone-list'),
  readZoneMetadata: a('read-zone-metadata'),
  readRecords: a('read-records'),
  exportZoneFile: a('export-zone-file'),
  recordWrite: a('record-write'),
  criticalRecordWrite: a('critical-record-write'),
  recordDelete: a('record-delete'),
  importRecords: a('import-records'),
  zoneSettingsWrite: a('zone-settings-write'),
  dnssecWrite: a('dnssec-write'),
  cachePurge: a('cache-purge'),
  zoneDelete: a('zone-delete'),
} as const;

/** The actions of a zone tool, before a critical record adds its own. */
const ZONE_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  [TOOL.getZone]: [ACTION.readZoneMetadata],
  [TOOL.getZoneSettings]: [ACTION.readZoneMetadata],
  [TOOL.getDnssec]: [ACTION.readZoneMetadata],
  [TOOL.listRecords]: [ACTION.readRecords, ACTION.readZoneMetadata],
  [TOOL.getRecord]: [ACTION.readRecords, ACTION.readZoneMetadata],
  [TOOL.exportRecords]: [ACTION.exportZoneFile, ACTION.readZoneMetadata],
  [TOOL.createRecord]: [ACTION.recordWrite],
  [TOOL.updateRecord]: [ACTION.recordWrite],
  [TOOL.deleteRecord]: [ACTION.recordWrite, ACTION.recordDelete],
  [TOOL.importRecords]: [ACTION.importRecords],
  [TOOL.editZoneSettings]: [ACTION.zoneSettingsWrite],
  [TOOL.editDnssec]: [ACTION.dnssecWrite],
  [TOOL.purgeCache]: [ACTION.cachePurge],
  [TOOL.deleteZone]: [ACTION.zoneDelete],
};

/** The record tools a critical record (apex, wildcard, MX, NS) adds `critical-record-write` to. */
const RECORD_TOOLS: ReadonlySet<string> = new Set([
  TOOL.createRecord,
  TOOL.updateRecord,
  TOOL.deleteRecord,
]);

/** `ServicePlugin.parts` of the `cloudflare-dns` plugin. */
export function partsOfCloudflareDns(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
): PartsOutcome {
  const read = readCloudflareDnsCall(tool, args, resources, account);
  if ('denied' in read) return declinedOf(read);

  if (tool === TOOL.listZones) {
    const root = rootResourceOf(resources, cloudflareDnsResourceTypes);
    if (root === undefined) return { declined: ROOT_UNKNOWN };
    return { parts: [{ type: ACCOUNT_TYPE, resource: root.ref, action: ACTION.readZoneList }] };
  }

  const actions = ZONE_ACTIONS[tool];
  if (actions === undefined) return { declined: `unknown ${SERVICE_ID} tool '${tool}'.` };
  const target = resolveZoneResource(args, resources, account);
  if ('denied' in target) return { declined: target.denied };
  const zone = target.resource;
  const reached =
    RECORD_TOOLS.has(tool) && recordSensitivity(args, zoneNameOf(zone)) === 'critical'
      ? [...actions, ACTION.criticalRecordWrite]
      : actions;
  return {
    parts: reached.map((action): Part => ({ type: ZONE_TYPE, resource: zone.ref, action })),
  };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const cloudflareDnsToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listZones]: [ACTION.readZoneList],
  ...Object.fromEntries(
    Object.entries(ZONE_ACTIONS).map(([tool, actions]) => [
      tool,
      RECORD_TOOLS.has(tool) ? [...actions, ACTION.criticalRecordWrite] : actions,
    ]),
  ),
};
