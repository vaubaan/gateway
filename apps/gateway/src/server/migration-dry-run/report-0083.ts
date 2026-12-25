/**
 * Migration 0083 (the rights of the SDK 6 plugins, lot 7 step 9) in a dry run. Its lines come
 * from the very SELECTs the migration runs (`migration-0083/generate.ts`), created once as its
 * temporary tables (`prepare`, dropped by `release` before it runs), per plugin: what becomes of each stored right (kept, renamed, tombe, unlabelled, out
 * of level, qualified on a narrower label, merged with an old id missing, a branch write not
 * given to a label that may hold a protected branch (by the label's id), moved to a qualifier,
 * correspondent or zone label), the types moved, the labels written, the correspondent patterns
 * not converted (by their shape, never their value), the webmail entries to sort by hand, the
 * zone lists that differ between parents, the rights the fold reduced, and the missions left
 * out (by id). Nothing passes in silence: a right no category takes stops the migration, and so
 * does an id or a type it does not know (`blocked`, which names the account by its id).
 */
import frozen from '../../../migrations/inputs/0083/inputs.json' with { type: 'json' };
import { definitions, withDefinitions } from '../migration-0083/generate';
import {
  HOLDS_THE_OLD_ID,
  MAY_TAKE_A_PROTECTED_BRANCH,
  RULES_TAKING_THE_QUALIFIER_BEFORE,
  sortsOnlyTheQualifier,
} from '../migration-0083/sql-pieces';
import { PROTECTED_ONLY_5X } from '../migration-0083/decisions';
import { definitionStatements } from '../migration-0083/migration-text';
import { rootOf, type Migration0083Inputs } from '../migration-0083/inputs';
import type { Count, Exec, MigrationReport, ReportLine, Rows } from './report-lines';

let prefix: string | null = null;
/**
 * The migration's SELECTs, as a WITH clause, from the frozen inputs bundled with the command
 * (the image traces only `migrations/*.sql`).
 */
const W = (): string => (prefix ??= withDefinitions(frozen as Migration0083Inputs));

const quote = (v: string): string => `'${v.replaceAll("'", "''")}'`;

/**
 * The level each action's 5.x id was decided at, in the stored level's words: its type when the
 * type is a 5.x grant level, else the nearest parent that is one, else the root. A call naming a
 * resource was judged on the label of that resource, and one naming none on root (5.x
 * `candidateHoldings`, "Root reaches no resource"): a right a dropped label held at that level
 * let calls pass on v2.0.0-alpha.54. Vercel's `deploy` sits on the environment in SDK 6 and was
 * decided on the project in 5.x. Report-only: the migration does not read it.
 */
export function servedLevels(inputs: Migration0083Inputs): [string, string, string][] {
  const rows: [string, string, string][] = [];
  for (const [service, plugin] of Object.entries(inputs.plugins)) {
    const grants = new Set(plugin.grant5.map((g) => plugin.formerLevels[g] ?? g));
    const parentOf = new Map(plugin.types.map((t) => [t.id, t.parent]));
    const root = rootOf(plugin);
    const asStored = (type: string) => (plugin.types.length > 1 && type === root ? 'root' : type);
    for (const [action, type] of Object.entries(plugin.actions)) {
      let at: string | null | undefined = type;
      while (at !== null && at !== undefined && !grants.has(at)) at = parentOf.get(at);
      rows.push([service, action, at === null || at === undefined ? 'root' : asStored(at)]);
    }
  }
  return rows;
}

/**
 * The 5.x ids qualified at v2.0.0-alpha.54 (`envScoped5`), each with its plugin: held without a
 * qualifier, such a right served no call there. An id touched with an env was qualified
 * (`qualifyRiskId`), one touched without was refused (`isAcceptableInEnv`), and a right matched
 * only the very id (`accepted_risks.has`); the label's rights were read as stored.
 */
export function envScopedIds(inputs: Migration0083Inputs): [string, string][] {
  return Object.entries(inputs.plugins).flatMap(([service, plugin]) =>
    plugin.envScoped5.map((id): [string, string] => [service, id]),
  );
}

/** The report's own tables, after the migration's: the 5.x levels and the qualified 5.x ids. */
const REPORT_TABLES = ['m83_served5', 'm83_scoped5'] as const;

let statements: readonly string[] | null = null;
/**
 * What `prepare` runs: the migration's definitions as its temporary tables, with their
 * indexes, then `m83_served5 (service, action, level)` and `m83_scoped5 (service, id)`.
 */
function prepareStatements(): readonly string[] {
  if (statements) return statements;
  const inputs = frozen as Migration0083Inputs;
  const insert = (table: string, rows: readonly (readonly string[])[]) =>
    rows.length === 0
      ? []
      : [
          `INSERT INTO ${table} VALUES ${rows.map((r) => `(${r.map(quote).join(', ')})`).join(', ')};`,
        ];
  statements = [
    ...definitionStatements(inputs),
    'CREATE TEMP TABLE m83_served5 (service TEXT, action TEXT, level TEXT);',
    ...insert('m83_served5', servedLevels(inputs)),
    'CREATE TEMP TABLE m83_scoped5 (service TEXT, id TEXT);',
    ...insert('m83_scoped5', envScopedIds(inputs)),
  ];
  return statements;
}

/** Every table `prepare` creates, the last first. */
const preparedTables = (): string[] =>
  [...definitions(frozen as Migration0083Inputs).map((d) => d.name), ...REPORT_TABLES].reverse();

/** The rights 0083 drops that let calls pass in 5.x, by the line they go on. */
const SERVED_FATES: Readonly<Record<string, string>> = {
  'out-of-level': 'outside their label level',
  'qualified-narrow': 'qualified on a narrower label',
};

/** A per-plugin total of `SERVED_FATES`, not its per-mission detail. */
const SERVED_DROP = /^[a-z][a-z0-9-]* rights that served in 5\.x and drop, [^:]+$/;

/** The fates of a stored right the report names, by the line it goes on. */
const FATES: Readonly<Record<string, string>> = {
  kept: 'rights kept',
  renamed: 'rights renamed',
  tombe: 'rights dropped (tombe)',
  unlabelled: 'rights held through unlabelled, dropped',
  'out-of-level': 'rights outside their label level, dropped',
  'qualified-narrow': 'qualified rights on a narrower label, dropped',
  'qualified-kept': 'qualified rights kept on their label, which sorts only the qualifier',
  'qualified-reused':
    'qualified rights moved to the label of that name the account has, which sorts only the qualifier',
  'qualified-held':
    'qualified rights dropped, the label of that name the account has holds the action',
  'qualified-widens':
    'qualified rights dropped, a mission picks the label of that name the account has without the root',
  'qualifier-unknown': 'qualified rights whose qualifier has no entry, dropped',
  'merge-missing': 'rights merging with an old id the label lacked, dropped',
  'protected-content':
    'rights not given, the label lacked the protected-branch id and may hold a protected branch',
  'on-unsorted': 'rights on Unsorted, dropped',
  qualified: 'qualified rights moved to their qualifier label',
  correspondent: 'correspondent rights moved to their correspondent label',
  zone: 'zone rights moved to their zone label',
  'zone-lists-differ': 'zone rights dropped, lists differing between parents',
  'zone-no-list': 'zone rights dropped, no list to write',
};

/** A pattern's shape: each run of letters and digits becomes `x` (`*@*.acme.io` → `*@*.x.x`). */
export function shapeOf(pattern: string): string {
  return pattern.replace(/[^*?@.[\]!-]+/g, 'x');
}

const num = (v: string | number | null | undefined): number => Number(v ?? 0);

/** The 5.x fallback ids of the plugins of `PROTECTED_ONLY_5X`, as an SQL list. */
const FALLBACKS = Object.values(PROTECTED_ONLY_5X)
  .map((p) => quote(p.fallback5))
  .join(', ');

/**
 * A glob piece (`bp`, of `m83_bpiece`) every name it may meet is a 5.x working name: only
 * letters, digits, `.`, `_`, `/`, `-` or `*`, and, before its first star (or whole, and one
 * character more), the start of one of the plugin's `workingPrefixes`.
 */
const inWorkingNames = (bp: string): string => {
  const working = Object.entries(PROTECTED_ONLY_5X).flatMap(([service, p]) =>
    p.workingPrefixes.map((w) => `(${quote(service)}, ${quote(w)})`),
  );
  return `(${bp}.piece NOT GLOB '*[^a-z0-9._/*-]*' AND EXISTS (SELECT 1 FROM (VALUES ${working.join(', ')}) wp
      WHERE wp.column1 = ${bp}.service AND CASE WHEN instr(${bp}.piece, '*') = 0
        THEN ${bp}.piece GLOB wp.column2 || '?*'
        ELSE substr(${bp}.piece, 1, instr(${bp}.piece, '*') - 1) GLOB wp.column2 || '*' END))`;
};

/**
 * A rule (`lr`) that may take a branch outside the 5.x working names: an `and` rule with no name
 * condition, not negated, whose every glob is within them, or an `or` rule with a condition that
 * is not one, or none. Report-only: the migration does not read it.
 */
const mayTakeOutsideWorking = (lr: string): string => {
  const within = (c: string) => `(${c}.field = 'name' AND ${c}.negated = 0
        AND NOT EXISTS (SELECT 1 FROM m83_bpiece bp WHERE bp.rule_id = ${c}.rule_id
          AND bp.position = ${c}.position AND bp.piece <> '' AND NOT ${inWorkingNames('bp')}))`;
  return `NOT (
      (${lr}.operator = 'and' AND EXISTS (SELECT 1 FROM label_rule_conditions wc
        WHERE wc.rule_id = ${lr}.id AND ${within('wc')}))
      OR (${lr}.operator = 'or' AND EXISTS (SELECT 1 FROM label_rule_conditions wc WHERE wc.rule_id = ${lr}.id)
        AND NOT EXISTS (SELECT 1 FROM label_rule_conditions wc WHERE wc.rule_id = ${lr}.id
          AND NOT ${within('wc')})))`;
};

function lines(rows: Rows): ReportLine[] {
  const out: ReportLine[] = [];
  const push = (label: string, value: number) => {
    if (value !== 0) out.push({ label, value });
  };
  for (const r of rows(`SELECT COUNT(*) AS n FROM label_rights`)) {
    push('rights stored before 0083, every account', num(r.n));
  }
  for (const r of rows(`SELECT service, output, fate, COUNT(*) AS n FROM m83_out3
    GROUP BY service, output, fate ORDER BY service, output, fate`)) {
    const fate = String(r.fate);
    // Output B of a zone id that tombe on its label is counted once, on its zone line.
    if (r.output === 'B' && !fate.startsWith('zone')) continue;
    push(`${String(r.service)} ${FATES[fate] ?? `rights ${fate}`}`, num(r.n));
  }
  for (const r of rows(`SELECT service, COUNT(*) AS n FROM (
      SELECT service, label_id, new_id FROM m83_out3
      WHERE output = 'A' AND fate IN ('kept', 'renamed', 'qualified-kept') GROUP BY service, label_id, new_id HAVING COUNT(*) > 1)
    GROUP BY service ORDER BY service`)) {
    push(`${String(r.service)} rights merged into one, the strictest`, num(r.n));
  }
  // Each action a label loses because it lacked an old id merging into it (`merge-missing`,
  // m83_out2): per label, the old ids it held and those it lacked, then per mission picking it.
  // The label by its id, never its name.
  const mergeMissing = `SELECT o.service, o.account_id, o.label_id, o.new_id,
      group_concat(DISTINCT o.risk_id) AS held,
      (SELECT group_concat(rq.old) FROM m83_req rq
        WHERE rq.service = o.service AND rq.new_id = o.new_id
          AND NOT EXISTS (SELECT 1 FROM m83_out o2 WHERE ${HOLDS_THE_OLD_ID})) AS lacked
    FROM m83_out3 o WHERE o.output = 'A' AND o.fate = 'merge-missing'
    GROUP BY o.service, o.account_id, o.label_id, o.new_id, coalesce(o.q, '')`;
  const sorted = (list: unknown): string =>
    String(list ?? '')
      .split(',')
      .sort()
      .join(', ');
  for (const r of rows(
    `SELECT * FROM (${mergeMissing}) ORDER BY service, account_id, label_id, new_id`,
  )) {
    push(
      `${String(r.service)} rights merging with an old id the label lacked, dropped: account ${String(r.account_id)}, label ${String(r.label_id)}, holds ${sorted(r.held)}, lacks ${sorted(r.lacked)}: ${String(r.new_id)} not granted`,
      1,
    );
  }
  for (const r of rows(`SELECT d.service, ml.mission_id, d.account_id, d.label_id, COUNT(*) AS n,
        group_concat(DISTINCT d.new_id) AS actions
      FROM (${mergeMissing}) d JOIN mission_labels ml ON ml.label_id = d.label_id
      GROUP BY d.service, ml.mission_id, d.account_id, d.label_id
      ORDER BY d.service, ml.mission_id, d.account_id, d.label_id`)) {
    push(
      `${String(r.service)} rights merging with an old id the label lacked, dropped: mission ${String(r.mission_id)}, account ${String(r.account_id)}, label ${String(r.label_id)} (${sorted(r.actions)})`,
      num(r.n),
    );
  }
  // Each action a label does not get because it lacked the old id that decided protected
  // branches alone and may hold one (`protected-content`, m83_out2, P934): per label, by its id,
  // the reason (no rule, or the first rule that may take such a branch, by its position), then
  // per mission picking it.
  const protectedContent = `SELECT o.service, o.account_id, o.label_id, o.new_id,
      group_concat(DISTINCT o.risk_id) AS held,
      (SELECT group_concat(p5.old) FROM m83_prot5 p5
        WHERE p5.service = o.service AND p5.new_id = o.new_id) AS lacked,
      (SELECT MIN(lr.position) FROM label_rules lr WHERE lr.label_id = o.label_id
        AND ${MAY_TAKE_A_PROTECTED_BRANCH('lr')}) AS rule_at
    FROM m83_out3 o WHERE o.output = 'A' AND o.fate = 'protected-content'
    GROUP BY o.service, o.account_id, o.label_id, o.new_id`;
  for (const r of rows(
    `SELECT * FROM (${protectedContent}) ORDER BY service, account_id, label_id, new_id`,
  )) {
    const why =
      r.rule_at === null || r.rule_at === undefined
        ? 'it has no rule, so what it holds is not known'
        : `its rule at position ${String(r.rule_at)} may take a protected branch`;
    push(
      `${String(r.service)} rights not given, the label may hold a protected branch: account ${String(r.account_id)}, label ${String(r.label_id)}, holds ${sorted(r.held)}, lacks ${sorted(r.lacked)}, ${why}: ${String(r.new_id)} not granted`,
      1,
    );
  }
  for (const r of rows(`SELECT d.service, ml.mission_id, d.account_id, d.label_id, COUNT(*) AS n,
        group_concat(DISTINCT d.new_id) AS actions
      FROM (${protectedContent}) d JOIN mission_labels ml ON ml.label_id = d.label_id
      GROUP BY d.service, ml.mission_id, d.account_id, d.label_id
      ORDER BY d.service, ml.mission_id, d.account_id, d.label_id`)) {
    push(
      `${String(r.service)} rights not given, the label may hold a protected branch: mission ${String(r.mission_id)}, account ${String(r.account_id)}, label ${String(r.label_id)} (${sorted(r.actions)})`,
      num(r.n),
    );
  }
  // Each label given the merged action whose rules may take a branch outside the 5.x working
  // names (option A, Renaud 2026-12-23): 5.x asked for its fallback id there, the merged action
  // does not. A label that held the fallback is not listed: 5.x let those writes pass. Per label
  // by its id, with its first such rule by position, then per mission picking it.
  const wider = `SELECT o.service, o.account_id, o.label_id, o.new_id,
      (SELECT MIN(lr.position) FROM label_rules lr WHERE lr.label_id = o.label_id
        AND ${mayTakeOutsideWorking('lr')}) AS rule_at
    FROM m83_out3 o JOIN m83_prot5 p5 ON p5.service = o.service AND p5.new_id = o.new_id
    WHERE o.output = 'A' AND o.fate IN ('kept', 'renamed')
      AND NOT EXISTS (SELECT 1 FROM m83_rr f WHERE f.label_id = o.label_id AND f.base IN (${FALLBACKS}))
    GROUP BY o.service, o.account_id, o.label_id, o.new_id`;
  for (const r of rows(`SELECT * FROM (${wider}) WHERE rule_at IS NOT NULL
      ORDER BY service, account_id, label_id, new_id`)) {
    push(
      `${String(r.service)} rights given beyond the 5.x feature names: account ${String(r.account_id)}, label ${String(r.label_id)}, its rule at position ${String(r.rule_at)} may take a branch outside the 5.x feature names; it now gets the label's branch-write, where 5.x asked for github.uncategorized-write`,
      1,
    );
  }
  for (const r of rows(`SELECT d.service, ml.mission_id, d.account_id, d.label_id, COUNT(*) AS n,
        group_concat(DISTINCT d.new_id) AS actions
      FROM (${wider}) d JOIN mission_labels ml ON ml.label_id = d.label_id
      WHERE d.rule_at IS NOT NULL
      GROUP BY d.service, ml.mission_id, d.account_id, d.label_id
      ORDER BY d.service, ml.mission_id, d.account_id, d.label_id`)) {
    push(
      `${String(r.service)} rights given beyond the 5.x feature names: mission ${String(r.mission_id)}, account ${String(r.account_id)}, label ${String(r.label_id)} (${sorted(r.actions)})`,
      num(r.n),
    );
  }
  for (const r of rows(`SELECT l.service, COUNT(*) AS n FROM m83_lab l
      JOIN labels x ON x.id = l.label_id WHERE x.level <> l.level GROUP BY l.service ORDER BY l.service`)) {
    push(`${String(r.service)} labels moved to their SDK 6 type`, num(r.n));
  }
  for (const r of rows(`SELECT service, COUNT(*) AS n FROM m83_res
      WHERE level_stored IS NOT NULL AND level <> level_stored GROUP BY service ORDER BY service`)) {
    push(`${String(r.service)} resources moved to their SDK 6 type`, num(r.n));
  }
  // The totals print even at 0, so a 0 is read, not deduced (Refacto, 2026-12-22).
  for (const r of rows(`SELECT
      (SELECT COUNT(*) FROM m83_typed WHERE type IS NOT NULL) AS typed,
      (SELECT COUNT(*) FROM m83_typed WHERE type IS NULL) AS untold,
      (SELECT COUNT(*) FROM m83_mfill) AS filled`)) {
    out.push({ label: 'resources stored without a type, typed by 0083', value: num(r.typed) });
    out.push({
      label: 'resources stored without a type 0083 cannot tell, left without one',
      value: num(r.untold),
    });
    out.push({ label: 'resources given a field from their metadata', value: num(r.filled) });
  }
  for (const r of rows(`SELECT service, type IS NOT NULL AS typed, COUNT(*) AS n FROM m83_typed
      GROUP BY service, typed ORDER BY service, typed DESC`)) {
    push(
      num(r.typed) === 1
        ? `${String(r.service)} resources stored without a type, typed by 0083`
        : `${String(r.service)} resources stored without a type 0083 cannot tell, left without one: refused until their next discovery`,
      num(r.n),
    );
  }
  for (const r of rows(`SELECT service, field, COUNT(*) AS n FROM m83_mfill
      GROUP BY service, field ORDER BY service, field`)) {
    push(
      `${String(r.service)} resources given their ${String(r.field)} field from their metadata`,
      num(r.n),
    );
  }
  for (const r of rows(`SELECT service, made_for, COUNT(*) AS n FROM m83_new
      GROUP BY service, made_for ORDER BY service, made_for`)) {
    push(`${String(r.service)} ${String(r.made_for)} labels written`, num(r.n));
  }
  for (const r of rows(`SELECT service, fate, COUNT(*) AS n FROM m83_corule
      WHERE fate IN ('name', 'domain') GROUP BY service, fate ORDER BY service, fate`)) {
    push(
      `${String(r.service)} correspondent ${r.fate === 'name' ? 'addresses' : '@domains'} converted to rules`,
      num(r.n),
    );
  }
  const shapes = new Map<string, number>();
  for (const r of rows(`SELECT service, source FROM m83_corule WHERE fate = 'not-converted'`)) {
    const key = `${String(r.service)} correspondent patterns not converted, shape ${shapeOf(String(r.source))}`;
    shapes.set(key, (shapes.get(key) ?? 0) + 1);
  }
  for (const [label, n] of [...shapes].sort()) push(label, n);
  for (const r of rows(`SELECT service, account_id, COUNT(*) AS n FROM (
      SELECT service, account_id FROM m83_corule WHERE fate = 'webmail'
      UNION ALL SELECT service, account_id FROM m83_zentry2 WHERE fate = 'webmail')
    GROUP BY service, account_id ORDER BY service, account_id`)) {
    push(
      `${String(r.service)} webmail entries to sort by hand: account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  for (const r of rows(`SELECT service, account_id, COUNT(*) AS n FROM m83_zentry2
      WHERE fate = 'not-converted' GROUP BY service, account_id ORDER BY service, account_id`)) {
    push(
      `${String(r.service)} zone entries not converted: account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  for (const r of rows(`SELECT service, account_id, COUNT(*) AS n FROM m83_zdiffer
      GROUP BY service, account_id ORDER BY service, account_id`)) {
    push(
      `${String(r.service)} zone lists differing between parents: account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  for (const r of rows(`SELECT service, level, mission_id, COUNT(DISTINCT name) AS n FROM m83_zpick z
      WHERE left_out = 1 GROUP BY service, level, mission_id ORDER BY service, level, mission_id`)) {
    push(
      `${String(r.service)} zone labels of type ${String(r.level)} left out: mission ${String(r.mission_id)}`,
      num(r.n),
    );
  }
  // Each right 0083 drops that let calls pass on alpha.54, by the mission picking its label. A
  // label folding (Gmail's mailbox labels) was read at the root's level, as the mailbox it
  // stood for. The root label of a fold plugin never served there unless its id is one the root
  // decided (`rootDecides5`, none for Gmail): Gmail declared singleResource, so a call naming no
  // resource went to the labels of the one mailbox, root never asked (v2.0.0-alpha.54,
  // plugins/gmail/src/paths.ts and packages/gateway-core/src/risk-gateway.ts).
  const servedDrops = `SELECT o.service, o.account_id, o.label_id, o.fate, o.new_id FROM m83_out3 o
      JOIN m83_served5 s ON s.service = o.service AND s.action = o.new_id
      WHERE o.output = 'A' AND o.fate IN ('out-of-level', 'qualified-narrow')
        AND coalesce(o.builtin, '') <> 'unsorted'
        AND (o.froot = 0 OR EXISTS (SELECT 1 FROM m83_fold5 f5
          WHERE f5.service = o.service AND f5.id = o.base))
        AND (CASE WHEN o.fold = 1 OR o.froot = 1 THEN 'root' ELSE o.level END) = s.level
        AND NOT (o.q IS NULL AND EXISTS (SELECT 1 FROM m83_scoped5 e
          WHERE e.service = o.service AND e.id = o.base))`;
  for (const r of rows(`SELECT d.service, d.fate, COUNT(*) AS n FROM (${servedDrops}) d
      GROUP BY d.service, d.fate ORDER BY d.service, d.fate`)) {
    push(
      `${String(r.service)} rights that served in 5.x and drop, ${SERVED_FATES[String(r.fate)] ?? String(r.fate)}`,
      num(r.n),
    );
  }
  for (const r of rows(`SELECT d.service, d.fate, ml.mission_id, d.account_id, COUNT(*) AS n,
        group_concat(DISTINCT d.new_id) AS actions
      FROM (${servedDrops}) d JOIN mission_labels ml ON ml.label_id = d.label_id
      GROUP BY d.service, d.fate, ml.mission_id, d.account_id
      ORDER BY d.service, d.fate, ml.mission_id, d.account_id`)) {
    push(
      `${String(r.service)} rights that served in 5.x and drop, ${SERVED_FATES[String(r.fate)] ?? String(r.fate)}: mission ${String(r.mission_id)}, account ${String(r.account_id)} (${String(r.actions).split(',').sort().join(', ')})`,
      num(r.n),
    );
  }
  // A root qualified right for a label reused: the missions picking the root that end
  // without it on that label (all of them when it drops, those not picking the label else,
  // option S1 aside).
  for (const r of rows(`SELECT o.service, o.fate, ml.mission_id, o.account_id, COUNT(*) AS n
      FROM m83_out3 o JOIN mission_labels ml ON ml.label_id = o.label_id
      WHERE o.output = 'A' AND o.fate IN ('qualified-reused', 'qualified-held', 'qualified-widens')
        AND (o.fate = 'qualified-widens' OR (NOT EXISTS (SELECT 1 FROM mission_labels m2
          WHERE m2.mission_id = ml.mission_id AND m2.account_id = ml.account_id
            AND m2.label_id = o.reuse_id)
          AND NOT EXISTS (SELECT 1 FROM m83_s1 s1 WHERE s1.mission_id = ml.mission_id
            AND s1.account_id = ml.account_id AND s1.reuse_id = o.reuse_id AND s1.covered = 1)))
      GROUP BY o.service, o.fate, ml.mission_id, o.account_id
      ORDER BY o.service, o.fate, ml.mission_id, o.account_id`)) {
    push(
      `${String(r.service)} root qualified rights a mission loses, ${String(r.fate).slice('qualified-'.length)}: mission ${String(r.mission_id)}, account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  // Option S1, applied (Renaud, 2026-12-23; `m83_s1`): a mission picking the root without the
  // label reused picks that label too when every right the label keeps is a root qualified right
  // of the same action no wider; the root qualified rights it keeps so, per mission and account.
  // The missions S1 does not cover are on the lines above.
  for (const r of rows(`SELECT o.service, s1.mission_id, o.account_id, COUNT(*) AS n
      FROM m83_out3 o JOIN m83_s1 s1 ON s1.reuse_id = o.reuse_id AND s1.account_id = o.account_id
      JOIN mission_labels ml ON ml.label_id = o.label_id AND ml.mission_id = s1.mission_id
      WHERE o.output = 'A' AND o.fate IN ('qualified-reused', 'qualified-held') AND s1.covered = 1
      GROUP BY o.service, s1.mission_id, o.account_id
      ORDER BY o.service, s1.mission_id, o.account_id`)) {
    push(
      `${String(r.service)} root qualified rights kept by option S1, the mission picking the label they go to: mission ${String(r.mission_id)}, account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  // Per account, for the reader: its 5.x correspondent labels, and the pieces of them 0083
  // converts to no rule (a webmail domain, a wider pattern, an identifier of another shape).
  for (const r of rows(`SELECT service, account_id, NULL AS fate, COUNT(*) AS n FROM m83_al5
      GROUP BY service, account_id
    UNION ALL SELECT service, account_id, fate, COUNT(*) FROM m83_corule
      WHERE fate NOT IN ('name', 'domain') GROUP BY service, account_id, fate
    ORDER BY 1, 2, 3`)) {
    push(
      r.fate === null
        ? `${String(r.service)} correspondent labels: account ${String(r.account_id)}`
        : `${String(r.service)} correspondent pieces converted to no rule, ${String(r.fate)}: account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  for (const r of rows(`SELECT e.service, COUNT(*) AS n FROM m83_feff e
      WHERE NOT EXISTS (SELECT 1 FROM m83_fgrant g WHERE g.account_id = e.account_id AND g.new_id = e.new_id)
      GROUP BY e.service ORDER BY e.service`)) {
    push(`${String(r.service)} rights reduced by the fold`, num(r.n));
  }
  for (const r of rows(
    `SELECT DISTINCT service, mission_id FROM m83_fleft ORDER BY service, mission_id`,
  )) {
    push(`${String(r.service)} left out of the folded root: mission ${String(r.mission_id)}`, 1);
  }
  return out;
}

/**
 * Why a label of the name the migration writes is not reused (`l`, the account's label; `n`, the
 * label written; `mq`, its qualifier's entry when it is one): the first condition of
 * `m83_reuse` it fails, in that order. Its "a user label, not folding" never fails here: a
 * built-in label's name starts with `*`, and no plugin with a fold has a qualifier.
 */
const TAKEN_BECAUSE = `CASE
    WHEN n.made_for <> 'qualifier' THEN 'only a qualifier label is ever reused'
    WHEN l.level <> n.level THEN 'at the type ' || l.level
    WHEN NOT EXISTS (SELECT 1 FROM label_rules lr WHERE lr.label_id = l.label_id) THEN 'no rule'
    WHEN NOT (${sortsOnlyTheQualifier('l.label_id')})
      THEN 'a rule that does not fix ' || mq.field || ' = ' || mq.value
    WHEN EXISTS (SELECT 1 ${RULES_TAKING_THE_QUALIFIER_BEFORE})
      THEN 'after a rule of label ' || (SELECT l2.label_id ${RULES_TAKING_THE_QUALIFIER_BEFORE}
        ORDER BY lb.position LIMIT 1) || ' that could take ' || mq.field || ' = ' || mq.value
    ELSE 'taken'
  END`;

const NOT_ACTIONS = 'rights of SDK 6 accounts on an id no action has';
const ACCOUNT_LABELS = 'account_labels of SDK 6 accounts';
const UNKNOWN_TYPES = 'labels and resources of SDK 6 accounts at a type their plugin lacks';

export const REPORT_0083: MigrationReport = {
  version: 83,
  before: (_count: Count, rows?: Rows): ReportLine[] => (rows ? lines(rows) : []),
  after: (count: Count): ReportLine[] => [
    {
      label: NOT_ACTIONS,
      value:
        count(`${W()}SELECT COUNT(*) AS n FROM label_rights g JOIN labels l ON l.id = g.label_id
        JOIN m83_acct a ON a.account_id = l.account_id
        WHERE NOT EXISTS (SELECT 1 FROM m83_action x WHERE x.service = a.service AND x.action = g.risk_id)`),
    },
    {
      label: ACCOUNT_LABELS,
      value: count(
        `${W()}SELECT COUNT(*) AS n FROM account_labels al JOIN m83_acct a ON a.account_id = al.account_id`,
      ),
    },
    { label: UNKNOWN_TYPES, value: count(`${W()}SELECT COUNT(*) AS n FROM m83_unknown_level`) },
  ],
  stopped: (_before, after) =>
    after
      .filter((line) => line.value !== 0)
      .map((line) => `${line.label}: ${line.value} after, 0 expected`),
  // The rights that served in 5.x and drop, one total per plugin and fate: narrowings the
  // migration decides (lot 7, Vercel's deploy and env-var writes on a narrower label), never a stop.
  losses: (before) =>
    before
      .filter((line) => SERVED_DROP.test(line.label))
      .map((line) => `${line.label}: ${line.value}`),
  prepare: (exec: Exec): void => {
    for (const sql of prepareStatements()) exec(sql);
  },
  release: (exec: Exec): void => {
    for (const table of preparedTables()) exec(`DROP TABLE IF EXISTS temp.${table};`);
  },
  blocked: (rows: Rows): string[] => {
    return [
      ...rows(
        `SELECT account_id, risk_id, COUNT(DISTINCT label_id) AS n FROM m83_out3
          WHERE fate = 'unknown' AND output = 'A' GROUP BY account_id, risk_id ORDER BY account_id, risk_id`,
      ).map(
        (r) =>
          `account ${String(r.account_id)}: a right on ${String(r.risk_id)}, an id no table and no action knows, on ${String(r.n)} label${num(r.n) === 1 ? '' : 's'}`,
      ),
      ...rows(
        `SELECT account_id, COUNT(*) AS n FROM m83_out3 WHERE fate IS NULL GROUP BY account_id`,
      ).map((r) => `account ${String(r.account_id)}: ${String(r.n)} rights no category takes`),
      ...rows(`SELECT account_id, what, level, COUNT(*) AS n FROM m83_unknown_level
          GROUP BY account_id, what, level ORDER BY account_id`).map(
        (r) =>
          `account ${String(r.account_id)}: ${String(r.n)} ${String(r.what)}s at the type ${String(r.level)}, which its plugin lacks`,
      ),
      ...rows(
        `SELECT account_id, COUNT(*) AS n FROM m83_root_label GROUP BY account_id ORDER BY account_id`,
      ).map(
        (r) =>
          `account ${String(r.account_id)}: ${String(r.n)} user labels at the root type of its plugin`,
      ),
      ...rows(`SELECT account_id, n FROM m83_fmany ORDER BY account_id`).map(
        (r) =>
          `account ${String(r.account_id)}: ${String(r.n)} resources at the level its labels fold from`,
      ),
      // One line per label of the name the migration writes: its id, never its name, and the first
      // condition of `m83_reuse` it fails, so the next run says exactly what to rename.
      ...rows(
        `SELECT DISTINCT c.account_id, c.level, n.made_for, l.label_id, ${TAKEN_BECAUSE} AS why
          FROM m83_collision c
          JOIN m83_new n ON n.account_id = c.account_id AND n.name = c.name AND n.level = c.level
          JOIN m83_lab l ON l.account_id = c.account_id AND l.name = c.name
          LEFT JOIN m83_qual mq ON mq.service = n.service AND mq.label = n.name AND mq.type = n.level
            AND n.made_for = 'qualifier'
          WHERE c.why = 'taken'
          ORDER BY c.account_id, c.level, n.made_for, l.label_id`,
      ).map(
        (r) =>
          `account ${String(r.account_id)}: the ${String(r.level)} label the migration writes for a ${String(r.made_for)} is taken by label ${String(r.label_id)}: ${String(r.why)}; rename that label before the update`,
      ),
      ...rows(
        `SELECT account_id, COUNT(DISTINCT name) AS n FROM m83_collision WHERE why = 'twice'
          GROUP BY account_id ORDER BY account_id`,
      ).map(
        (r) =>
          `account ${String(r.account_id)}: ${String(r.n)} label name${num(r.n) === 1 ? '' : 's'} the migration would write twice`,
      ),
    ];
  },
};
