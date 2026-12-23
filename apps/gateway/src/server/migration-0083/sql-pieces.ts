/**
 * The pieces migration 0083's SELECTs are built from (`generate.ts`, `definitions`): literal tables,
 * the shape checks of its inputs, and the SQL fragments its decisions name. Moved out of
 * `generate.ts` unchanged, for the file-size budget.
 */
import { rootOf, type Migration0083Inputs, type PluginInputs, type ZoneInputs } from './inputs';

import { FOLDS } from './decisions';

/** One step of the migration: a SELECT, kept as a TEMP table, read as a CTE by the report. */
export interface Definition {
  readonly name: string;
  readonly sql: string;
  /** A recursive SELECT: `name` refers to itself, with these columns. */
  readonly recursive?: readonly string[];
}

export const q = (value: string | null): string =>
  value === null ? 'NULL' : `'${value.replaceAll("'", "''")}'`;

/** A table of literal rows; none: an empty table of those columns. */
export function values(
  columns: readonly string[],
  rows: readonly (readonly (string | number | null)[])[],
): string {
  if (rows.length === 0) {
    return `SELECT ${columns.map((c) => `NULL AS ${c}`).join(', ')} WHERE 0`;
  }
  const lit = (v: string | number | null) => (typeof v === 'number' ? String(v) : q(v));
  const body = rows.map((row) => `(${row.map(lit).join(', ')})`).join(',\n    ');
  const cols = columns.map((c, i) => `column${i + 1} AS ${c}`).join(', ');
  return `SELECT ${cols} FROM (VALUES\n    ${body})`;
}

export const entries = <T>(
  inputs: Migration0083Inputs,
  f: (id: string, p: PluginInputs) => T[],
): T[] => Object.entries(inputs.plugins).flatMap(([id, p]) => f(id, p));

/** Whether a ref is exactly `owner/repo`: one `/`, two names, no `:`. */
export const repositoryRef = (ref: string): string =>
  `(instr(${ref}, ':') = 0 AND instr(${ref}, '/') > 1 AND length(${ref}) > instr(${ref}, '/')
          AND instr(substr(${ref}, instr(${ref}, '/') + 1), '/') = 0)`;

/** The level a label of the type is stored at: `root` for the root of a plugin of several types. */
export function levelOfType(plugin: PluginInputs, type: string): string {
  return plugin.types.length > 1 && type === rootOf(plugin) ? 'root' : type;
}

export function renamed(plugin: PluginInputs, level: string): string {
  return plugin.formerLevels[level] ?? level;
}

/** Each zone former id goes to one label and action; two would be a table no one can read. */
export function zoneTargets(id: string, zones: readonly ZoneInputs[]) {
  const by = new Map<string, { label: string; type: string; action: string }>();
  for (const zone of zones) {
    for (const former of zone.formerIds) {
      const target = { label: zone.label, type: zone.type, action: zone.action };
      const known = by.get(former);
      if (known && JSON.stringify(known) !== JSON.stringify(target)) {
        throw new Error(`${id}: ${former} goes to two zone labels`);
      }
      by.set(former, target);
    }
  }
  return [...by].map(([former, t]) => [id, former, t.label, t.type, t.action] as const);
}

export function checkInputs(inputs: Migration0083Inputs): void {
  for (const [id, plugin] of Object.entries(inputs.plugins)) {
    for (const zone of plugin.zones) {
      if (zone.source !== 'metadata')
        throw new Error(`${id}: zone source ${zone.source} is not read`);
      if (!plugin.types.some((t) => t.id === zone.type && t.parent !== null)) {
        throw new Error(`${id}: zone type ${zone.type} has no parent`);
      }
    }
    for (const qual of plugin.qualifiers) {
      if (!plugin.types.some((t) => t.id === qual.type))
        throw new Error(`${id}: qualifier type ${qual.type}`);
    }
  }
  for (const id of Object.keys(FOLDS)) if (!inputs.plugins[id]) throw new Error(`fold: ${id}`);
}

/** A new id, as migration 0073 writes one (a UUID v7 from the clock and random bytes). */
export const NEW_ID = `lower(
    substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 1, 8) || '-'
    || substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 9, 4) || '-'
    || '7' || substr(hex(randomblob(2)), 2, 3) || '-'
    || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2, 3) || '-'
    || hex(randomblob(6))
  )`;

/**
 * A label of a qualifier's own type whose every rule fixes the qualifier's value (an `and`
 * rule with the condition `<field> = <value>`, or a rule of that one condition alone): every
 * resource it holds is the qualifier's, so `<service>[<q>].<id>` held on it is `<service>.<id>`
 * on it, and widens nothing (stripe's preset `live-and-test`, Refacto 2026-12-22). A label with
 * no rule, or any other rule, does not qualify: its right drops as qualified on a narrower label.
 * `label` is the label's id; read where `mq` is the qualifier's entry.
 */
export const sortsOnlyTheQualifier = (
  label: string,
) => `EXISTS (SELECT 1 FROM label_rules lr WHERE lr.label_id = ${label})
              AND NOT EXISTS (SELECT 1 FROM label_rules lr WHERE lr.label_id = ${label} AND NOT (
                (lr.operator = 'and' AND EXISTS (SELECT 1 FROM label_rule_conditions c
                  WHERE c.rule_id = lr.id AND c.field = mq.field AND c.glob = mq.value AND c.negated = 0))
                OR (EXISTS (SELECT 1 FROM label_rule_conditions c WHERE c.rule_id = lr.id)
                  AND NOT EXISTS (SELECT 1 FROM label_rule_conditions c WHERE c.rule_id = lr.id
                    AND NOT (c.field = mq.field AND c.glob = mq.value AND c.negated = 0)))))`;

/**
 * A condition (`c`) the qualifier's value never meets: on its field, not negated, one exact value
 * other than the qualifier's. Read as the engine matches (`matchesLabelPattern`: several globs
 * split on `,`, trimmed, case aside, `*` any run), so only a glob of letters, digits, `.`, `_`
 * or `-` is taken for one value: any other character (a wildcard, `?`, `[`, a comma, a space)
 * is read as possibly meeting it. Read where `mq` is the qualifier's entry.
 */
const excludesTheValue = (c: string): string =>
  `(${c}.field = mq.field AND ${c}.negated = 0 AND length(${c}.glob) > 0
                  AND ${c}.glob NOT GLOB '*[^A-Za-z0-9._-]*' AND lower(${c}.glob) <> lower(mq.value))`;

/**
 * A rule (`lr`) that can never take a resource of the qualifier's value: an `and` rule with a
 * condition the value never meets, or an `or` rule whose every condition is one (Refacto,
 * 2026-12-23). A pattern, a negation, or a rule with no condition on the field can take one.
 */
const neverTakesTheQualifier = (lr: string): string => `(
                (${lr}.operator = 'and' AND EXISTS (SELECT 1 FROM label_rule_conditions rc
                  WHERE rc.rule_id = ${lr}.id AND ${excludesTheValue('rc')}))
                OR (${lr}.operator = 'or' AND EXISTS (SELECT 1 FROM label_rule_conditions rc WHERE rc.rule_id = ${lr}.id)
                  AND NOT EXISTS (SELECT 1 FROM label_rule_conditions rc WHERE rc.rule_id = ${lr}.id
                    AND NOT ${excludesTheValue('rc')})))`;

/**
 * The 5.x ids that matched no call at v2.0.0-alpha.54, by plugin (Refacto, 2026-12-23): Resend's
 * two deprecated "audience" ids, whose patterns no slice of its classifier reached
 * (`plugins/resend/tests/unit/plugin.test.ts`, `risksUntouched`, at 093ec8128). A merge does not
 * require them: a label holding only the kept id keeps it, the merged action covering only calls
 * the kept id decided (`rights-to-sdk6-migration.test.ts`, "merged ids"). A label holding only
 * such an id still gets nothing, and one holding both keeps the strictest.
 */
export const MATCHED_NO_CALL_5X: Readonly<Record<string, readonly string[]>> = {
  resend: ['resend.audience-write', 'resend.read-audiences'],
};

/**
 * Whether right `o2` is the old id `rq.old` merging into right `o`'s action, held on `o`'s label
 * with `o`'s qualifier: the WHERE of a SELECT on `m83_out o2`. An id the action keeps (`kept`)
 * and one renamed into it (`renamed`) are one placement, so a label holding both holds every id;
 * any other category must be `o`'s. `m83_out2` drops `o` when one old id has no such `o2`; the
 * dry run names the ids lacking.
 */
export const HOLDS_THE_OLD_ID = `o2.output = 'A' AND o2.label_id = o.label_id AND o2.new_id = o.new_id
    AND (o2.category = o.category
      OR (o2.category IN ('kept', 'renamed') AND o.category IN ('kept', 'renamed')))
    AND coalesce(o2.q, '') = coalesce(o.q, '') AND o2.base = rq.old`;

/**
 * Whether the old id `rq.old` is one that decided writes on protected branches alone
 * (`PROTECTED_ONLY_5X`): read where `rq` is an entry of `m83_req`.
 */
export const PROTECTED_ONLY_ID = `EXISTS (SELECT 1 FROM m83_prot5 p5
      WHERE p5.service = rq.service AND p5.new_id = rq.new_id AND p5.old = rq.old)`;

/**
 * A rule (`lr`) of a label that may take a protected branch (`PROTECTED_ONLY_5X`): a name 5.x
 * called protected or the SDK 6 default rules keep apart (`m83_bopen`), or a branch GitHub
 * protects. Safe only when no condition on the protection field asks other than "unprotected"
 * and, for an `and` rule, one condition rules the names out and one rules GitHub's protection out;
 * for an `or` rule, every condition rules both out. A name condition, not negated, rules the names
 * out when no glob of it may meet one, and GitHub's protection out when no glob of it may meet a
 * listed branch whose protection field is "protected" (`m83_bgopen`); the condition
 * `protection = unprotected` rules GitHub's protection out alone. A condition on another field
 * (the identifier, the type) rules nothing out; a plugin with no protection entry: every rule may.
 * The rules before it are not read: an owner reorders them without the label's rights changing.
 */
export const MAY_TAKE_A_PROTECTED_BRANCH = (lr: string): string => `NOT EXISTS (
        SELECT 1 FROM m83_lab ll JOIN m83_pfield pf ON pf.service = ll.service
        WHERE ll.label_id = ${lr}.label_id
          AND NOT EXISTS (SELECT 1 FROM label_rule_conditions bc WHERE bc.rule_id = ${lr}.id
            AND bc.field = pf.field AND NOT (bc.negated = 0 AND lower(trim(bc.glob)) = pf.unprotected))
          AND ((${lr}.operator = 'and'
              AND EXISTS (SELECT 1 FROM label_rule_conditions bc WHERE bc.rule_id = ${lr}.id AND ${rulesOutNames('bc')})
              AND EXISTS (SELECT 1 FROM label_rule_conditions bc WHERE bc.rule_id = ${lr}.id AND ${rulesOutGithub('bc')}))
            OR (${lr}.operator = 'or'
              AND EXISTS (SELECT 1 FROM label_rule_conditions bc WHERE bc.rule_id = ${lr}.id)
              AND NOT EXISTS (SELECT 1 FROM label_rule_conditions bc WHERE bc.rule_id = ${lr}.id
                AND NOT (${rulesOutNames('bc')} AND ${rulesOutGithub('bc')})))))`;

function rulesOutNames(c: string): string {
  return `(${c}.field = 'name' AND ${c}.negated = 0 AND NOT EXISTS (SELECT 1 FROM m83_bopen bo
            WHERE bo.rule_id = ${c}.rule_id AND bo.position = ${c}.position))`;
}

/** Read where `pf` is the plugin's protection entry. */
function rulesOutGithub(c: string): string {
  return `((${c}.field = pf.field AND ${c}.negated = 0 AND lower(trim(${c}.glob)) = pf.unprotected)
            OR (${c}.field = 'name' AND ${c}.negated = 0 AND NOT EXISTS (SELECT 1 FROM m83_bgopen bg
              WHERE bg.rule_id = ${c}.rule_id AND bg.position = ${c}.position)))`;
}

/**
 * The rules (`lb`) of another label (`l2`) of the type of label `l` placed before `l`'s first
 * rule that could take a resource of the qualifier's value (first match wins: such a rule would
 * hold some of the qualifier's resources away from `l`, so `l` does not hold them all). The FROM
 * and WHERE of a SELECT, read where `l` is the label and `mq` its qualifier's entry: `m83_reuse`
 * refuses `l` when one exists, the dry run names the first.
 */
export const RULES_TAKING_THE_QUALIFIER_BEFORE = `FROM label_rules lb JOIN m83_lab l2 ON l2.label_id = lb.label_id
        WHERE lb.account_id = l.account_id AND l2.label_id <> l.label_id AND l2.level = l.level
          AND lb.position < (SELECT MIN(lr.position) FROM label_rules lr WHERE lr.label_id = l.label_id)
          AND NOT ${neverTakesTheQualifier('lb')}`;

/** The strictest of rights merging: asked when one asked, the smallest quota, the longest period. */
export const STRICTEST = `CASE WHEN MAX(gate = 'approval') = 1 THEN 'approval' ELSE 'auto' END AS gate,
    MIN(quota) AS quota, MAX(period_seconds) AS period_seconds`;
