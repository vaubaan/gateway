/**
 * The zone conversion of a ported plugin (lot 7, the recipient and guest zones): how the one migration of rights of the release turns a 5.x zone list (an account's
 * internal domains, its allowlist) into a label of the correspondent or attendee type, with one
 * rule per entry and the rights the old zone risks held. One format for every plugin, kept in
 * `porting/zone-labels.yaml` beside the porting table: no archive carries it, no gateway reads
 * it. Goes with the 5.x contract.
 *
 *   service: outlook
 *   labels:
 *     - label: Internal              # the label the migration writes on each account
 *       type: correspondent          # a type whose resources the calls name
 *       source: metadata             # where the list is: `metadata` of the type's parent
 *       key: internal_domains        #   resource (discovery's), or `setting` of the account
 *       field: domain                # each entry gives one rule: <field> is <entry>
 *       former_ids:                  # the 5.x zone risks whose rights the label takes, the
 *         - outlook.read-from-zone-internal   # strictest when several meet on one action
 *         - outlook.send-to-zone-internal
 *
 * What no list names (an external recipient) stays Unsorted: it carries no rights, and the
 * rights of a 5.x external zone « tombe » in the porting table. The migration gives a mission
 * the label only when that opens nothing the 5.x refused; otherwise it leaves it out and names
 * the mission in its dry-run report. Pure.
 */

import { CORE_SCHEMA, load } from 'js-yaml';

import type { ActionDeclaration } from './actions.ts';
import { TOMBE, type PortingTable } from './port-actions.ts';

export const ZONE_LABELS_PATH = 'porting/zone-labels.yaml';

export const ZONE_SOURCES = ['metadata', 'setting'] as const;

export interface ZoneLabel {
  readonly label: string;
  readonly type: string;
  readonly source: (typeof ZONE_SOURCES)[number];
  readonly key: string;
  readonly field: string;
  readonly formerIds: readonly string[];
}

export interface ZoneLabels {
  readonly service: string;
  readonly labels: readonly ZoneLabel[];
}

type Doc = Record<string, unknown>;
const isDoc = (x: unknown): x is Doc => typeof x === 'object' && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';

/** Parses a zone conversion's text; throws on a shape it cannot read. */
export function parseZoneLabels(text: string): ZoneLabels {
  const doc = load(text, { schema: CORE_SCHEMA });
  if (!isDoc(doc) || !isText(doc.service) || !Array.isArray(doc.labels)) {
    throw new Error('not a zone conversion: { service, labels }');
  }
  const labels = doc.labels.map((entry, i): ZoneLabel => {
    const where = `labels[${i}]`;
    if (!isDoc(entry)) throw new Error(`${where}: not a mapping`);
    for (const key of ['label', 'type', 'source', 'key', 'field'] as const) {
      if (!isText(entry[key])) throw new Error(`${where}.${key}: required`);
    }
    if (!(ZONE_SOURCES as readonly unknown[]).includes(entry.source)) {
      throw new Error(`${where}.source: one of ${ZONE_SOURCES.join(', ')}`);
    }
    if (!Array.isArray(entry.former_ids) || !entry.former_ids.every(isText)) {
      throw new Error(`${where}.former_ids: a list of ids`);
    }
    return {
      label: entry.label as string,
      type: entry.type as string,
      source: entry.source as ZoneLabel['source'],
      key: entry.key as string,
      field: entry.field as string,
      formerIds: entry.former_ids,
    };
  });
  return { service: doc.service, labels };
}

/**
 * What is wrong with a zone conversion against the plugin's declaration and porting table: a
 * label twice, a type that is not named by calls, a field rules cannot read on it, an old id
 * that was no risk, or that does not land, through the table, on an action of the type.
 */
export function zoneLabelsIssues(
  zones: ZoneLabels,
  declaration: {
    readonly service: string;
    readonly resourceTypes: readonly {
      readonly id: string;
      readonly finding?: string;
      readonly fields?: readonly { readonly name: string }[];
    }[];
    readonly actions: readonly Pick<ActionDeclaration, 'id' | 'type'>[];
    readonly table: PortingTable;
    readonly formerRiskIds?: readonly string[];
  },
): string[] {
  const issues: string[] = [];
  if (zones.service !== declaration.service) {
    issues.push(`service is '${zones.service}', not '${declaration.service}'`);
  }
  const labels = new Set<string>();
  for (const zone of zones.labels) {
    const at = `label '${zone.label}'`;
    if (labels.has(`${zone.type}\u0000${zone.label}`))
      issues.push(`${at}: twice on '${zone.type}'`);
    labels.add(`${zone.type}\u0000${zone.label}`);
    const type = declaration.resourceTypes.find((t) => t.id === zone.type);
    if (type === undefined) {
      issues.push(`${at}: no resource type '${zone.type}'`);
      continue;
    }
    if (type.finding !== 'named') issues.push(`${at}: '${zone.type}' is not named by calls`);
    const fields = ['name', ...(type.fields ?? []).map((f) => f.name)];
    if (!fields.includes(zone.field))
      issues.push(`${at}: '${zone.field}' is no rule field of '${zone.type}'`);
    if (zone.formerIds.length === 0) issues.push(`${at}: no former id`);
    for (const id of zone.formerIds) {
      if (declaration.formerRiskIds !== undefined && !declaration.formerRiskIds.includes(id)) {
        issues.push(`${at}: '${id}' was no risk of the SDK 5 catalog`);
      }
      const next = declaration.table.formerIds[id] ?? id;
      if (next === TOMBE) {
        issues.push(
          `${at}: '${id}' « tombe » in the porting table: its rights would have nowhere to go`,
        );
        continue;
      }
      const action = declaration.actions.find((a) => a.id === next);
      if (action === undefined) issues.push(`${at}: '${id}' lands on no action ('${next}')`);
      else if (action.type !== zone.type) {
        issues.push(
          `${at}: '${id}' lands on '${next}', an action of '${action.type}', not '${zone.type}'`,
        );
      }
    }
  }
  return issues;
}
