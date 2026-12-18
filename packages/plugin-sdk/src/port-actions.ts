/**
 * A plugin's SDK 6 `actions.yaml` from its SDK 5 `risk-catalog.yaml` (intent "Port my
 * plugin's risk catalog to actions"); `vaubaan-plugin port-actions` writes it. Goes with
 * the 5.x contract.
 *
 * ADR : docs/decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md.
 *
 * Mechanical part of a port only: each risk but the fallback becomes an action with the same
 * id (so the rights a store keeps on that id still name it), on the resource type its
 * macro-action's level maps to; the facts are the vector; the default limit is the base
 * budget's quota per day; the rate ceiling is the base budget's rate limit (D2: the speed is
 * the plugin's, never the user's). What has no place in SDK 6 is not guessed: it is listed as
 * a note for the author (a fallback, an environment override of the facts, a qualifier, an
 * environment restriction, scope caps, a macro-action's narrative). Pure.
 */

import { CORE_SCHEMA, load } from 'js-yaml';

const DAY_SECONDS = 86_400;

export interface PortedActions {
  readonly service: string;
  /** The text of `actions.yaml`. */
  readonly yaml: string;
  /** The starting porting table: the fallback, which « tombe »; the author adds each merge. */
  readonly formerIds: Readonly<Record<string, string>>;
  /** What the author must settle by hand, one line each. */
  readonly notes: readonly string[];
}

type Doc = Record<string, unknown>;

function isDoc(x: unknown): x is Doc {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** A YAML scalar, quoted when it needs to be. */
function scalar(value: string): string {
  return /^[A-Za-z0-9][\w ./()&,+-]*$/.test(value) &&
    !/: |#/.test(value) &&
    !/^(yes|no|true|false|null|on|off)$/i.test(value)
    ? value
    : `'${value.replace(/'/g, "''")}'`;
}

/** A folded block, wrapped at about 90 columns, under `indent`. */
function folded(text: string, indent: string): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line && `${line} ${word}`.length > 90 - indent.length) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return `>-\n${lines.map((l) => `${indent}${l}`).join('\n')}`;
}

/**
 * `actions.yaml` from a `risk-catalog.yaml` text. `typeOfLevel` maps each macro-action level
 * (`root` included) to the SDK 6 resource type id its actions sit on.
 */
export function portActions(
  catalogYaml: string,
  typeOfLevel: Readonly<Record<string, string>>,
): PortedActions {
  const doc = load(catalogYaml, { schema: CORE_SCHEMA });
  if (!isDoc(doc) || typeof doc.service !== 'string' || !Array.isArray(doc.risks)) {
    throw new Error('not a risk catalog: { service, risks, macro_actions }');
  }
  const service = doc.service;
  const notes: string[] = [];
  const formerIds: Record<string, string> = {};
  const groups = Array.isArray(doc.macro_actions) ? doc.macro_actions.filter(isDoc) : [];
  const groupOf = new Map<string, { level: string; quota: number; rate?: Doc }>();
  for (const group of groups) {
    const level = typeof group.level === 'string' ? group.level : 'root';
    if (typeof group.narrative === 'string') {
      notes.push(
        `macro-action '${String(group.id)}' had a narrative: move what still holds to the narrative of type '${typeOfLevel[level] ?? level}'`,
      );
    }
    for (const entry of Array.isArray(group.entries) ? group.entries.filter(isDoc) : []) {
      groupOf.set(String(entry.risk_id), {
        level,
        quota: typeof entry.quota === 'number' ? entry.quota : 0,
        ...(isDoc(entry.rate_limit) ? { rate: entry.rate_limit } : {}),
      });
    }
  }
  const out: string[] = [
    `# Actions of the \`${service}\` service (SDK 6, ADR plugin-sdk-6-declares-resource-types-actions-and-parts).`,
    '#',
    '# Spec : docs/spec/gateway-risk-model.md §4 (an action, the five facts), §4bis (rate ceilings).',
    '# Ported from risk-catalog.yaml by `vaubaan-plugin port-actions`: same ids, so the rights a',
    '# gateway keeps on them still name them. Never rename nor remove an id: deprecate it.',
    `service: ${service}`,
    '',
    'actions:',
  ];
  for (const risk of doc.risks.filter(isDoc)) {
    const id = String(risk.id);
    if (risk.fallback === true) {
      formerIds[id] = TOMBE;
      notes.push(
        `'${id}' was the catch-all: dropped (no catch-all in SDK 6, risk model §4.3); a call no action names is declined by parts()`,
      );
      continue;
    }
    const group = groupOf.get(id);
    if (!group && risk.deprecated !== true)
      notes.push(`'${id}' was in no macro-action: give it a type by hand`);
    const level = group?.level ?? 'root';
    const type = typeOfLevel[level];
    if (type === undefined) notes.push(`'${id}': level '${level}' maps to no resource type`);
    if (risk.vector_overrides !== undefined) {
      notes.push(
        `'${id}' had facts per environment: the environment becomes a rule field or a type of its own, and the action keeps one set of facts`,
      );
    }
    if (risk.qualified_by !== undefined) {
      notes.push(
        `'${id}' was qualified by '${String(risk.qualified_by)}': that level becomes a resource type (or a rule field) and the action sits on it`,
      );
    }
    if (risk.acceptable_in_envs !== undefined) {
      notes.push(
        `'${id}' was restricted to environments ${JSON.stringify(risk.acceptable_in_envs)}: no such restriction in SDK 6; the environment is a rule field, and the labels' rights decide`,
      );
    }
    if (risk.caps !== undefined || risk.infra_limits !== undefined) {
      notes.push(
        `'${id}' declared scope caps or infra limits: not in SDK 6 (the rate ceiling is the only speed bound)`,
      );
    }
    const vector = isDoc(risk.vector) ? risk.vector : {};
    out.push(
      `  - id: ${id}`,
      `    type: ${type ?? `TODO-${level}`}`,
      `    label: ${scalar(String(risk.label ?? ''))}`,
      `    reason: ${folded(String(risk.reason ?? ''), '      ')}`,
      `    facts: { reversibility: ${String(vector.reversibility)}, blast: ${String(vector.blast)}, data: ${String(vector.data)}, cost: ${String(vector.cost)}, visibility: ${String(vector.visibility)} }`,
      `    default_limit: { limit: ${group && group.quota > 0 ? group.quota : 1}, period_seconds: ${DAY_SECONDS} }`,
    );
    if (
      group?.rate &&
      typeof group.rate.max === 'number' &&
      typeof group.rate.window_seconds === 'number'
    ) {
      out.push(
        `    rate_ceiling: { calls: ${group.rate.max}, window_seconds: ${group.rate.window_seconds} }`,
      );
    }
    if (risk.deprecated === true) out.push('    deprecated: true');
    if (typeof risk.replaced_by === 'string') out.push(`    replaced_by: ${risk.replaced_by}`);
    out.push('');
  }
  return { service, yaml: `${out.join('\n').trimEnd()}\n`, formerIds, notes };
}

// ─────────────────────────────────────────────────────────────────────────────
// The porting table (lot 7, P780 = C)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Where a ported plugin keeps its porting table, from the plugin's folder: outside `src/`, so
 * no archive carries it and no gateway reads it. The one migration of rights of the release
 * reads every plugin's table when it is written (docs/handbook/plugin-sdk-6-porting.md).
 */
export const PORTING_TABLE_PATH = 'porting/action-ids.yaml';

/** The value of an old id that has no successor: its rights drop. */
export const TOMBE = 'tombe';

/** A plugin's porting table: each SDK 5 risk id that is not an action id any more. */
export interface PortingTable {
  readonly service: string;
  /** Old id → new action id, or `tombe`. An id kept as is is not listed. */
  readonly formerIds: Readonly<Record<string, string>>;
  /**
   * `most_permissive`: action → the actions one of whose parts every call reaching it also has
   * (`brevo.send-from: [brevo.send-to]`). The migration keeps, for such an action, the most
   * permissive of the rights merging on one label instead of the strictest: the call's
   * effective right stays its partner's. Only for the actions named here, never the default.
   */
  readonly mostPermissive?: Readonly<Record<string, readonly string[]>>;
  /**
   * `grant_with`: a new action no old id reaches → the actions whose rights grant it
   * (`brevo.campaign-from: [brevo.campaign-draft, brevo.campaign-send]`), which are also its
   * partners. The migration gives it, at the most permissive of those rights, to the labels of
   * its type a mission held beside one of them.
   */
  readonly grantWith?: Readonly<Record<string, readonly string[]>>;
}

/** Every action a call reaching `action` must also reach a part of, by the table. */
export function pairedActionsOf(table: PortingTable): Readonly<Record<string, readonly string[]>> {
  return { ...(table.mostPermissive ?? {}), ...(table.grantWith ?? {}) };
}

function idLists(value: unknown, key: string): Record<string, string[]> | undefined {
  if (value === undefined) return undefined;
  if (!isDoc(value)) throw new Error(`${key}: a mapping of action → list of actions`);
  const out: Record<string, string[]> = {};
  for (const [action, list] of Object.entries(value)) {
    if (!Array.isArray(list) || list.length === 0 || !list.every((x) => typeof x === 'string')) {
      throw new Error(`${key}.${action}: a non-empty list of actions`);
    }
    out[action] = list;
  }
  return out;
}

/** The text of a porting table. */
export function portingTableYaml(table: PortingTable): string {
  const rows = Object.entries(table.formerIds).map(([from, to]) => `  ${from}: ${to}`);
  return [
    `# Porting table of the \`${table.service}\` service: each SDK 5 risk id that is no SDK 6`,
    '# action id any more, and the action that takes its place, or `tombe` when its rights drop.',
    '# An id kept as is is not listed. Read by the one migration of rights of the release, never',
    '# by a gateway (docs/handbook/plugin-sdk-6-porting.md, "Rights of merged ids").',
    `service: ${table.service}`,
    rows.length === 0 ? 'former_ids: {}' : 'former_ids:',
    ...rows,
    '',
  ].join('\n');
}

/** Parses a porting table's text; throws on a shape that is not `{ service, former_ids }`. */
export function parsePortingTable(text: string): PortingTable {
  const doc = load(text, { schema: CORE_SCHEMA });
  if (!isDoc(doc) || typeof doc.service !== 'string' || !isDoc(doc.former_ids)) {
    throw new Error('not a porting table: { service, former_ids }');
  }
  const formerIds: Record<string, string> = {};
  for (const [from, to] of Object.entries(doc.former_ids)) {
    if (typeof to !== 'string') throw new Error(`former_ids.${from}: not an id nor ${TOMBE}`);
    formerIds[from] = to;
  }
  const mostPermissive = idLists(doc.most_permissive, 'most_permissive');
  const grantWith = idLists(doc.grant_with, 'grant_with');
  return {
    service: doc.service,
    formerIds,
    ...(mostPermissive === undefined ? {} : { mostPermissive }),
    ...(grantWith === undefined ? {} : { grantWith }),
  };
}

/**
 * What is wrong with a porting table against the plugin's actions and, while it still has
 * one, its SDK 5 risk ids: a key that is still an action, an old id of another service, a
 * value that is neither an action nor `tombe`, an old risk id neither kept nor listed.
 */
export function portingTableIssues(
  table: PortingTable,
  actions: readonly { readonly id: string }[],
  service: string,
  formerRiskIds?: readonly string[],
): string[] {
  const issues: string[] = [];
  const actionIds = new Set(actions.map((a) => a.id));
  if (table.service !== service) issues.push(`service is '${table.service}', not '${service}'`);
  for (const [from, to] of Object.entries(table.formerIds)) {
    if (!from.startsWith(`${service}.`)) issues.push(`'${from}': not an id of '${service}'`);
    if (actionIds.has(from))
      issues.push(`'${from}' is still an action: an id kept as is is not listed`);
    if (to !== TOMBE && !actionIds.has(to))
      issues.push(`'${from}' → '${to}': no such action (nor ${TOMBE})`);
    if (formerRiskIds !== undefined && !formerRiskIds.includes(from)) {
      issues.push(`'${from}' was no risk of the SDK 5 catalog`);
    }
  }
  for (const id of formerRiskIds ?? []) {
    if (!actionIds.has(id) && table.formerIds[id] === undefined) {
      issues.push(`'${id}' is neither an action nor in the table: give its successor or ${TOMBE}`);
    }
  }
  const targets = new Set(Object.values(table.formerIds));
  const pairs = [
    ['most_permissive', table.mostPermissive ?? {}],
    ['grant_with', table.grantWith ?? {}],
  ] as const;
  for (const [key, map] of pairs) {
    for (const [action, partners] of Object.entries(map)) {
      if (!actionIds.has(action)) issues.push(`${key}: '${action}' is no action`);
      for (const partner of partners) {
        if (!actionIds.has(partner)) issues.push(`${key}.${action}: '${partner}' is no action`);
        if (partner === action) issues.push(`${key}.${action}: not its own partner`);
      }
      const reached = targets.has(action) || (formerRiskIds ?? []).includes(action);
      if (key === 'most_permissive' && !reached) {
        issues.push(`most_permissive: no old id reaches '${action}': nothing merges on it`);
      }
      if (key === 'grant_with' && reached) {
        issues.push(
          `grant_with: an old id reaches '${action}': grant_with is for new actions only`,
        );
      }
    }
  }
  for (const action of Object.keys(table.mostPermissive ?? {})) {
    if (table.grantWith?.[action] !== undefined) {
      issues.push(`'${action}' is both most_permissive and grant_with`);
    }
  }
  return issues;
}
