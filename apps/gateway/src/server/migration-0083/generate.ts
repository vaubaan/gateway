/**
 * Writes migration 0083, the one migration of rights of the release (lot 7 step 9; docs/
 * handbook/plugin-sdk-6-porting.md, "The migration", "Stored types", "Qualified rights",
 * "Correspondents"), from the frozen copy of its inputs (`inputs.ts`). Pure: the same inputs
 * give the same text, byte for byte (`migration-0083-generated.test.ts`).
 *
 * The migration is a list of named SELECTs (`definitions`), each reading the store and the ones
 * before it. The migration keeps each as a TEMP table, checks its guards, then writes; the
 * dry-run report reads the same SELECTs as one WITH clause (`withDefinitions`), so what the
 * report counts is what the migration does.
 */
import { rootOf, type Migration0083Inputs, type PluginInputs, type ZoneInputs } from './inputs';

import {
  CORRESPONDENTS_5X,
  FOLDS,
  PROTECTED_ONLY_5X,
  SERVICE_FIELDS,
  WEBMAIL_DOMAINS,
  WEBMAIL_PREFIXES,
} from './decisions';

/** One step of the migration: a SELECT, kept as a TEMP table, read as a CTE by the report. */
export interface Definition {
  readonly name: string;
  readonly sql: string;
  /** A recursive SELECT: `name` refers to itself, with these columns. */
  readonly recursive?: readonly string[];
}

const q = (value: string | null): string =>
  value === null ? 'NULL' : `'${value.replaceAll("'", "''")}'`;

/** A table of literal rows; none: an empty table of those columns. */
function values(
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

const entries = <T>(inputs: Migration0083Inputs, f: (id: string, p: PluginInputs) => T[]): T[] =>
  Object.entries(inputs.plugins).flatMap(([id, p]) => f(id, p));

/** Whether a ref is exactly `owner/repo`: one `/`, two names, no `:`. */
const repositoryRef = (ref: string): string =>
  `(instr(${ref}, ':') = 0 AND instr(${ref}, '/') > 1 AND length(${ref}) > instr(${ref}, '/')
          AND instr(substr(${ref}, instr(${ref}, '/') + 1), '/') = 0)`;

/** The level a label of the type is stored at: `root` for the root of a plugin of several types. */
function levelOfType(plugin: PluginInputs, type: string): string {
  return plugin.types.length > 1 && type === rootOf(plugin) ? 'root' : type;
}

function renamed(plugin: PluginInputs, level: string): string {
  return plugin.formerLevels[level] ?? level;
}

/** Each zone former id goes to one label and action; two would be a table no one can read. */
function zoneTargets(id: string, zones: readonly ZoneInputs[]) {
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

function checkInputs(inputs: Migration0083Inputs): void {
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
const STRICTEST = `CASE WHEN MAX(gate = 'approval') = 1 THEN 'approval' ELSE 'auto' END AS gate,
    MIN(quota) AS quota, MAX(period_seconds) AS period_seconds`;

export function definitions(inputs: Migration0083Inputs): Definition[] {
  checkInputs(inputs);
  const defs: Definition[] = [];
  const def = (name: string, sql: string, recursive?: readonly string[]) =>
    defs.push({ name, sql, ...(recursive ? { recursive } : {}) });

  // ── The frozen inputs ──────────────────────────────────────────────────────────────
  def(
    'm83_plugin',
    values(
      ['service', 'root', 'multi', 'grant_one'],
      entries(inputs, (id, p) => [
        [
          id,
          rootOf(p),
          p.types.length > 1 ? 1 : 0,
          p.grant5.length === 1 && p.grant5[0] !== undefined ? renamed(p, p.grant5[0]) : null,
        ],
      ]),
    ),
  );
  def(
    'm83_type',
    values(
      ['service', 'type', 'parent', 'parent_level', 'level'],
      entries(inputs, (id, p) =>
        p.types.map((t) => [
          id,
          t.id,
          t.parent,
          t.parent === null ? null : levelOfType(p, t.parent),
          levelOfType(p, t.id),
        ]),
      ),
    ),
  );
  def(
    'm83_level',
    values(
      ['service', 'old', 'new'],
      entries(inputs, (id, p) => Object.entries(p.formerLevels).map(([o, n]) => [id, o, n])),
    ),
  );
  def(
    'm83_action',
    values(
      ['service', 'action', 'type', 'level'],
      entries(inputs, (id, p) =>
        Object.entries(p.actions).map(([a, t]) => [id, a, t, levelOfType(p, t)]),
      ),
    ),
  );
  def(
    'm83_port',
    values(
      ['service', 'old', 'new'],
      entries(inputs, (id, p) => Object.entries(p.formerIds).map(([o, n]) => [id, o, n])),
    ),
  );
  // The 5.x ids each action takes the rights of: all must be held for the right to stay, but
  // an id that matched no call (`MATCHED_NO_CALL_5X`).
  def(
    'm83_req',
    values(
      ['service', 'new_id', 'old'],
      entries(inputs, (id, p) =>
        p.ids5.flatMap((old) => {
          if (MATCHED_NO_CALL_5X[id]?.includes(old) === true) return [];
          const target = old in p.formerIds ? p.formerIds[old] : old in p.actions ? old : null;
          return target === null || target === undefined ? [] : [[id, target, old]];
        }),
      ),
    ),
  );
  // The 5.x ids that decided writes on protected branches alone, and the names 5.x called
  // protected (`PROTECTED_ONLY_5X`): exact, or a prefix followed by one character at least.
  def(
    'm83_prot5',
    values(
      ['service', 'new_id', 'old'],
      Object.entries(PROTECTED_ONLY_5X).map(([id, p]) => [id, p.action, p.id]),
    ),
  );
  def(
    'm83_pname',
    values(
      ['service', 'name', 'prefix'],
      Object.entries(PROTECTED_ONLY_5X).flatMap(([id, p]) => [
        ...p.names.map((n) => [id, n, 0]),
        ...p.prefixes.map((n) => [id, n, 1]),
      ]),
    ),
  );
  def(
    'm83_pfield',
    values(
      ['service', 'field', 'protected', 'unprotected'],
      Object.entries(PROTECTED_ONLY_5X).map(([id, p]) => [
        id,
        p.protection.field,
        p.protection.protected,
        p.protection.unprotected,
      ]),
    ),
  );
  def(
    'm83_mp',
    values(
      ['service', 'action'],
      entries(inputs, (id, p) => Object.keys(p.mostPermissive).map((a) => [id, a])),
    ),
  );
  def(
    'm83_gw',
    values(
      ['service', 'action', 'source'],
      entries(inputs, (id, p) =>
        Object.entries(p.grantWith).flatMap(([a, sources]) => sources.map((s) => [id, a, s])),
      ),
    ),
  );
  def(
    'm83_zone',
    values(
      ['service', 'label', 'type', 'key', 'field'],
      entries(inputs, (id, p) => p.zones.map((z) => [id, z.label, z.type, z.key, z.field])),
    ),
  );
  def(
    'm83_zt',
    values(
      ['service', 'former_id', 'label', 'type', 'action'],
      entries(inputs, (id, p) => zoneTargets(id, p.zones).map((row) => [...row])),
    ),
  );
  def(
    'm83_qual',
    values(
      ['service', 'qualifier', 'label', 'type', 'field', 'value'],
      entries(inputs, (id, p) =>
        p.qualifiers.map((x) => [id, x.qualifier, x.label, x.type, x.field, x.value]),
      ),
    ),
  );
  def(
    'm83_fold',
    values(
      ['service', 'level'],
      Object.entries(FOLDS).map(([id, f]) => [id, f.level]),
    ),
  );
  def(
    'm83_fold5',
    values(
      ['service', 'id'],
      Object.entries(FOLDS).flatMap(([id, f]) => f.rootDecides5.map((x) => [id, x])),
    ),
  );
  def(
    'm83_corr5',
    values(
      ['service', 'level5', 'type'],
      Object.entries(CORRESPONDENTS_5X).map(([id, c]) => [id, c.level, c.type]),
    ),
  );
  def(
    'm83_webmail',
    values(
      ['domain'],
      WEBMAIL_DOMAINS.map((d) => [d]),
    ),
  );
  def(
    'm83_webmail_prefix',
    values(
      ['prefix'],
      WEBMAIL_PREFIXES.map((d) => [d]),
    ),
  );
  def(
    'm83_sfield',
    values(
      ['service', 'level', 'field', 'label_name', 'value', 'otherwise'],
      SERVICE_FIELDS.flatMap((f) =>
        Object.entries(f.values).map(([name, value]) => [
          f.service,
          f.level,
          f.field,
          name,
          value,
          f.otherwise,
        ]),
      ),
    ),
  );

  // ── The store as the migration reads it ────────────────────────────────────────────
  def(
    'm83_acct',
    `SELECT a.id AS account_id, a.service FROM accounts a
  JOIN m83_plugin p ON p.service = a.service`,
  );

  // Each label with its type after the renames; `fold`: a user label at the fold level;
  // `froot`: the root label of a fold plugin's account.
  def(
    'm83_lab',
    `SELECT l.id AS label_id, l.account_id, a.service, l.name, l.builtin,
    coalesce(m.new, l.level) AS level,
    CASE WHEN l.builtin IS NULL AND f.level = coalesce(m.new, l.level) THEN 1 ELSE 0 END AS fold,
    CASE WHEN l.builtin = 'root' AND f.level IS NOT NULL THEN 1 ELSE 0 END AS froot
  FROM labels l JOIN m83_acct a ON a.account_id = l.account_id
  LEFT JOIN m83_level m ON m.service = a.service AND m.old = l.level
  LEFT JOIN m83_fold f ON f.service = a.service`,
  );

  // Each resource with its type after the renames; no level stored: the grant's one level.
  def(
    'm83_res',
    `SELECT r.id AS resource_id, r.account_id, a.service, r.metadata_json,
    coalesce(m.new, r.level, p.grant_one) AS level, r.level AS level_stored
  FROM account_resources r JOIN m83_acct a ON a.account_id = r.account_id
  JOIN m83_plugin p ON p.service = a.service
  LEFT JOIN m83_level m ON m.service = a.service AND m.old = r.level`,
  );

  // A resource stored without a type gets one only where it follows for certain, never by
  // supposing (Refacto, 2026-12-22): its plugin has one SDK 6 type, or its ref's exact form says
  // it. GitHub (repository, branch): at every tag its discovery wrote a repository as
  // `owner/repo` and a branch as `owner/repo:branch`, never with a level, and an owner or a
  // repository name never holds `/` nor `:` (OWNER_NAME, REPO_NAME). Any other row stays
  // without a type: refused until its next discovery, counted by the dry run.
  def(
    'm83_onetype',
    values(
      ['service', 'type'],
      entries(inputs, (id, p) => (p.types.length === 1 && p.types[0] ? [[id, p.types[0].id]] : [])),
    ),
  );
  def(
    'm83_typed',
    `SELECT r.id AS resource_id, a.service, coalesce(o.type, CASE WHEN a.service = 'github' THEN
      CASE WHEN ${repositoryRef('r.ref')} THEN 'repository'
        WHEN instr(r.ref, ':') > 1 AND length(r.ref) > instr(r.ref, ':')
          AND ${repositoryRef("substr(r.ref, 1, instr(r.ref, ':') - 1)")} THEN 'branch' END END) AS type
  FROM account_resources r JOIN m83_acct a ON a.account_id = r.account_id
  LEFT JOIN m83_onetype o ON o.service = a.service
  WHERE r.level IS NULL`,
  );

  // A rule field a 5.x plugin read from a key of the resource's metadata (`paths.ruleFields`,
  // `from: { metadata }`): Railway's environment alone. Written into fields_json where the
  // metadata holds it as text and discovery gave no value yet; the placement reads no metadata.
  def(
    'm83_mfield',
    values(
      ['service', 'type', 'field', 'key'],
      [['railway', 'environment', 'environment', 'environment']],
    ),
  );
  def(
    'm83_mfill',
    `SELECT r.id AS resource_id, a.service, mf.field, json_extract(r.metadata_json, '$.' || mf.key) AS value
  FROM account_resources r JOIN m83_acct a ON a.account_id = r.account_id
  JOIN m83_mfield mf ON mf.service = a.service
  LEFT JOIN m83_level m ON m.service = a.service AND m.old = r.level
  LEFT JOIN m83_typed t ON t.resource_id = r.id
  WHERE mf.type = coalesce(m.new, r.level, t.type)
    AND json_valid(r.metadata_json) AND json_type(r.metadata_json, '$.' || mf.key) = 'text'
    AND (r.fields_json IS NULL OR NOT json_valid(r.fields_json)
      OR json_type(r.fields_json, '$.' || mf.field) IS NULL)`,
  );

  // The 5.x correspondent labels (Gmail's), kept in account_labels.
  def(
    'm83_al5',
    `SELECT al.id, al.account_id, a.service, al.name, al.pattern, c.type
  FROM account_labels al JOIN m83_acct a ON a.account_id = al.account_id
  JOIN m83_corr5 c ON c.service = a.service AND c.level5 = al.level
  WHERE al.kind = 'user'`,
  );

  // Each stored right, its qualifier (`[q]`) and base id apart.
  def(
    'm83_rr',
    `SELECT g.label_id, l.account_id, l.service, l.builtin, l.level, l.fold, l.froot,
    g.risk_id, g.gate, g.quota, g.period_seconds,
    CASE WHEN instr(g.risk_id, '[') > 0 AND instr(g.risk_id, '].') > instr(g.risk_id, '[')
      THEN substr(g.risk_id, instr(g.risk_id, '[') + 1, instr(g.risk_id, '].') - instr(g.risk_id, '[') - 1)
    END AS q,
    CASE WHEN instr(g.risk_id, '[') > 0 AND instr(g.risk_id, '].') > instr(g.risk_id, '[')
      THEN substr(g.risk_id, 1, instr(g.risk_id, '[') - 1) || substr(g.risk_id, instr(g.risk_id, '].') + 1)
      ELSE g.risk_id
    END AS base
  FROM label_rights g JOIN m83_lab l ON l.label_id = g.label_id`,
  );

  // ── The labels that may hold a branch 5.x called protected ─────────────────────────
  // Each glob of a name condition, not negated, on a label of a plugin of `m83_prot5`, split as
  // the engine splits a pattern (`,`, trimmed spaces).
  def(
    'm83_bpiece',
    `SELECT c.rule_id, c.position, l.service, l.account_id, '' AS piece, c.glob || ',' AS rest
    FROM label_rule_conditions c JOIN label_rules lr ON lr.id = c.rule_id
    JOIN m83_lab l ON l.label_id = lr.label_id
    WHERE c.field = 'name' AND c.negated = 0
      AND l.service IN (SELECT service FROM m83_prot5)
  UNION ALL
  SELECT rule_id, position, service, account_id, lower(trim(substr(rest, 1, instr(rest, ',') - 1))),
    substr(rest, instr(rest, ',') + 1)
  FROM m83_bpiece WHERE rest <> ''`,
    ['rule_id', 'position', 'service', 'account_id', 'piece', 'rest'],
  );
  // A glob that may meet a protected name, read as the engine matches (case aside, `*` any
  // run, none included): a character other than a letter, a digit, `.`, `_`, `/`, `-` or
  // `*` is read as possibly meeting one; else it meets an exact name it globs, and a prefix
  // when, without a star, it is the prefix and more, or when the part before its first star and
  // the prefix start alike.
  def(
    'm83_bopen',
    `SELECT DISTINCT bp.rule_id, bp.position FROM m83_bpiece bp
    WHERE bp.piece <> '' AND (bp.piece GLOB '*[^a-z0-9._/*-]*'
      OR EXISTS (SELECT 1 FROM m83_pname pn WHERE pn.service = bp.service AND pn.prefix = 0
        AND pn.name GLOB bp.piece)
      OR EXISTS (SELECT 1 FROM m83_pname pn WHERE pn.service = bp.service AND pn.prefix = 1
        AND CASE WHEN instr(bp.piece, '*') = 0 THEN bp.piece GLOB pn.name || '?*'
          ELSE pn.name GLOB substr(bp.piece, 1, instr(bp.piece, '*') - 1) || '*'
            OR substr(bp.piece, 1, instr(bp.piece, '*') - 1) GLOB pn.name || '*' END))`,
  );
  // A glob that may meet a branch the account lists as protected at GitHub (its protection field,
  // SDK 6 discovery; a 5.x discovery wrote none, so a 5.x store lists none): a character read as
  // possibly meeting one, as above, or a listed branch's name, case aside, it globs.
  def(
    'm83_bgopen',
    `SELECT DISTINCT bp.rule_id, bp.position FROM m83_bpiece bp
    JOIN m83_pfield pf ON pf.service = bp.service
    WHERE bp.piece <> '' AND (bp.piece GLOB '*[^a-z0-9._/*-]*'
      OR EXISTS (SELECT 1 FROM account_resources r WHERE r.account_id = bp.account_id
        AND r.fields_json IS NOT NULL AND json_valid(r.fields_json)
        AND json_extract(r.fields_json, '$."' || pf.field || '"') = pf.protected
        AND lower(r.display_name) GLOB bp.piece))`,
  );
  // The labels of such a plugin with a rule, none of which may take a protected branch.
  def(
    'm83_bsafe',
    `SELECT l.label_id FROM m83_lab l
    WHERE l.service IN (SELECT service FROM m83_prot5)
      AND EXISTS (SELECT 1 FROM label_rules lr WHERE lr.label_id = l.label_id)
      AND NOT EXISTS (SELECT 1 FROM label_rules lr WHERE lr.label_id = l.label_id
        AND ${MAY_TAKE_A_PROTECTED_BRANCH('lr')})`,
  );

  // ── What becomes of each right ─────────────────────────────────────────────────────
  // Output A: the right on the label that held it (or the label its qualifier names).
  // Output B: a zone former id's right on its zone label. A zone id has both (the porting
  // table says what becomes of it on its label, the zone file what the zone label gets).
  def(
    'm83_out',
    `SELECT r.*, 'A' AS output,
    CASE WHEN pt.old IS NOT NULL THEN pt.new ELSE r.base END AS new_id,
    CASE
      WHEN r.builtin = 'unsorted' THEN 'on-unsorted'
      WHEN r.q = 'unlabelled' THEN 'unlabelled'
      WHEN pt.old IS NOT NULL AND pt.new IS NULL THEN 'tombe'
      WHEN ma.action IS NULL THEN 'unknown'
      WHEN r.froot = 1 AND f5.id IS NULL THEN 'out-of-level'
      WHEN r.q IS NOT NULL THEN CASE
        WHEN mq.qualifier IS NOT NULL THEN CASE
          WHEN coalesce(r.builtin, '') <> 'root' THEN CASE
            WHEN ma.type = mq.type AND r.level = ma.level AND ${sortsOnlyTheQualifier('r.label_id')}
              THEN 'qualified-kept'
            ELSE 'qualified-narrow' END
          WHEN ma.type <> mq.type THEN 'out-of-level'
          ELSE 'qualified' END
        WHEN al.id IS NOT NULL THEN CASE
          WHEN ma.type <> al.type THEN 'out-of-level'
          ELSE 'correspondent' END
        ELSE 'qualifier-unknown' END
      WHEN (CASE WHEN r.fold = 1 THEN 'root' ELSE r.level END) = ma.level
        OR (p.multi = 0 AND r.builtin = 'root')
        THEN CASE WHEN pt.old IS NOT NULL THEN 'renamed' ELSE 'kept' END
      ELSE 'out-of-level'
    END AS category,
    CASE WHEN mq.qualifier IS NOT NULL THEN mq.label WHEN al.id IS NOT NULL THEN al.name END AS t_name,
    CASE WHEN mq.qualifier IS NOT NULL THEN mq.type WHEN al.id IS NOT NULL THEN al.type END AS t_type
  FROM m83_rr r JOIN m83_plugin p ON p.service = r.service
  LEFT JOIN m83_port pt ON pt.service = r.service AND pt.old = r.base
  LEFT JOIN m83_action ma ON ma.service = r.service
    AND ma.action = CASE WHEN pt.old IS NOT NULL THEN pt.new ELSE r.base END
  LEFT JOIN m83_fold5 f5 ON f5.service = r.service AND f5.id = r.base
  LEFT JOIN m83_qual mq ON mq.service = r.service AND mq.qualifier = r.q
  LEFT JOIN m83_al5 al ON al.account_id = r.account_id AND al.name = r.q
UNION ALL
  SELECT r.*, 'B' AS output, zt.action AS new_id,
    CASE
      WHEN r.builtin = 'unsorted' THEN 'on-unsorted'
      WHEN r.q IS NOT NULL THEN 'qualifier-unknown'
      WHEN r.froot = 1 AND f5.id IS NULL THEN 'out-of-level'
      WHEN (CASE WHEN r.fold = 1 THEN 'root' ELSE r.level END) = t.parent_level THEN 'zone'
      ELSE 'out-of-level'
    END AS category,
    zt.label AS t_name, zt.type AS t_type
  FROM m83_rr r
  JOIN m83_zt zt ON zt.service = r.service AND zt.former_id = r.base
  JOIN m83_type t ON t.service = r.service AND t.type = zt.type
  LEFT JOIN m83_fold5 f5 ON f5.service = r.service AND f5.id = r.base`,
  );

  // "Merging never widens": a right stays only when its label held each old id it merges
  // (`HOLDS_THE_OLD_ID`), but an id that decided protected branches alone (`m83_prot5`, P934):
  // lacking it, the label keeps the action when none of its rules may take a protected branch
  // (`m83_bsafe`), else drops it (`protected-content`).
  def(
    'm83_out2',
    `SELECT o.*,
    CASE
      WHEN o.output <> 'A' OR o.category NOT IN ('kept', 'renamed', 'qualified-kept', 'qualified', 'correspondent')
        OR EXISTS (SELECT 1 FROM m83_mp mp WHERE mp.service = o.service AND mp.action = o.new_id)
        THEN o.category
      WHEN EXISTS (
          SELECT 1 FROM m83_req rq
          WHERE rq.service = o.service AND rq.new_id = o.new_id AND NOT ${PROTECTED_ONLY_ID}
            AND NOT EXISTS (SELECT 1 FROM m83_out o2 WHERE ${HOLDS_THE_OLD_ID}))
        THEN 'merge-missing'
      WHEN EXISTS (
          SELECT 1 FROM m83_req rq
          WHERE rq.service = o.service AND rq.new_id = o.new_id AND ${PROTECTED_ONLY_ID}
            AND NOT EXISTS (SELECT 1 FROM m83_out o2 WHERE ${HOLDS_THE_OLD_ID}))
        AND NOT EXISTS (SELECT 1 FROM m83_bsafe bs WHERE bs.label_id = o.label_id)
        THEN 'protected-content'
      ELSE o.category
    END AS final
  FROM m83_out o`,
  );

  // ── Zone lists, read on the zone type's parent resources ──────────────────────────
  def(
    'm83_zlist',
    `SELECT r.account_id, z.service, z.label, z.type, z.key, z.field, r.resource_id,
    (SELECT json_group_array(v) FROM (
      SELECT DISTINCT trim(lower(CAST(j.value AS TEXT))) AS v
      FROM json_each(CASE json_type(r.metadata_json, '$."' || z.key || '"')
        WHEN 'array' THEN json_extract(r.metadata_json, '$."' || z.key || '"')
        WHEN 'text' THEN json_array(json_extract(r.metadata_json, '$."' || z.key || '"'))
        ELSE '[]' END) j
      WHERE j.type = 'text' AND trim(j.value) <> ''
      ORDER BY v)) AS list
  FROM m83_zone z
  JOIN m83_type t ON t.service = z.service AND t.type = z.type
  JOIN m83_res r ON r.service = z.service AND r.level = t.parent
  WHERE r.metadata_json IS NOT NULL AND json_valid(r.metadata_json)`,
  );
  // A zone label whose lists differ between parents is not written (no rule names a parent yet,
  // risk model §16): one parent's list would open another's sends.
  def(
    'm83_zdiffer',
    `SELECT DISTINCT account_id, service, label, type FROM m83_zlist
  GROUP BY account_id, service, label, type, key, field HAVING COUNT(DISTINCT list) > 1`,
  );
  def(
    'm83_zentry',
    `SELECT DISTINCT zl.account_id, zl.service, zl.label, zl.type, zl.field,
    CAST(j.value AS TEXT) AS entry
  FROM m83_zlist zl JOIN json_each(zl.list) j
  WHERE NOT EXISTS (SELECT 1 FROM m83_zdiffer d WHERE d.account_id = zl.account_id
      AND d.label = zl.label AND d.type = zl.type)`,
  );
  def(
    'm83_zentry2',
    `SELECT e.*,
    CASE WHEN e.field = 'domain' AND (e.entry IN (SELECT domain FROM m83_webmail)
      OR EXISTS (SELECT 1 FROM m83_webmail_prefix w WHERE e.entry GLOB w.prefix || '.*'))
      THEN 'webmail'
      WHEN e.entry GLOB '*[*?[]*' THEN 'not-converted'
      ELSE 'rule' END AS fate
  FROM m83_zentry e`,
  );

  // ── Gmail's 5.x correspondent labels: their patterns and addresses ────────────────
  def(
    'm83_piece',
    `SELECT id, account_id, service, '' AS piece, coalesce(pattern, '') || ',' AS rest
    FROM m83_al5
  UNION ALL
  SELECT id, account_id, service, trim(substr(rest, 1, instr(rest, ',') - 1)),
    substr(rest, instr(rest, ',') + 1)
  FROM m83_piece WHERE rest <> ''`,
    ['id', 'account_id', 'service', 'piece', 'rest'],
  );
  def(
    'm83_corule',
    `SELECT p.id AS al_id, p.account_id, p.service, p.piece AS source,
    CASE
      WHEN p.piece GLOB '[*]@*' AND substr(p.piece, 3) NOT GLOB '*[*?[@]*' AND substr(p.piece, 3) <> ''
        THEN CASE WHEN lower(substr(p.piece, 3)) IN (SELECT domain FROM m83_webmail)
          OR EXISTS (SELECT 1 FROM m83_webmail_prefix w WHERE lower(substr(p.piece, 3)) GLOB w.prefix || '.*')
          THEN 'webmail' ELSE 'domain' END
      WHEN p.piece NOT GLOB '*[*?[]*' AND p.piece GLOB '?*@?*' THEN 'name'
      ELSE 'not-converted'
    END AS fate,
    CASE WHEN p.piece GLOB '[*]@*' THEN lower(substr(p.piece, 3)) ELSE lower(p.piece) END AS value
  FROM m83_piece p WHERE p.piece <> ''
  UNION ALL
  SELECT al.id, al.account_id, al.service, i.identifier,
    CASE WHEN i.identifier NOT GLOB '*[*?[]*' AND i.identifier GLOB '?*@?*' THEN 'name'
      ELSE 'not-converted' END,
    lower(i.identifier)
  FROM m83_al5 al JOIN account_label_identifiers i ON i.label_id = al.id`,
  );

  // ── The labels the migration writes ────────────────────────────────────────────────
  // A label the account already has under a qualifier label's name, at its type, whose every
  // rule fixes the qualifier's value and before whose first rule no rule of another label of
  // that type could take a resource of that value (one that never can, `mode = test` before the
  // label `live`, widens nothing: Refacto, 2026-12-23): it holds only the qualifier's resources,
  // so the root's qualified rights may go there (P915, option A, Renaud 2026-12-22). Any other
  // label of that name stops the migration.
  def(
    'm83_reuse',
    `SELECT l.account_id, l.service, l.name, l.level, l.label_id
    FROM m83_lab l JOIN m83_qual mq ON mq.service = l.service AND mq.label = l.name AND mq.type = l.level
    WHERE l.builtin IS NULL AND l.fold = 0
      AND ${sortsOnlyTheQualifier('l.label_id')}
      AND NOT EXISTS (SELECT 1 ${RULES_TAKING_THE_QUALIFIER_BEFORE})`,
  );
  def(
    'm83_new',
    `SELECT DISTINCT o.account_id, o.service, o.t_name AS name, o.t_type AS level, 'qualifier' AS made_for
    FROM m83_out2 o WHERE o.final = 'qualified'
      AND NOT EXISTS (SELECT 1 FROM m83_reuse u WHERE u.account_id = o.account_id
        AND u.name = o.t_name AND u.level = o.t_type)
  UNION
  SELECT DISTINCT e.account_id, e.service, e.label, e.type, 'zone' FROM m83_zentry2 e WHERE e.fate = 'rule'
  UNION
  SELECT DISTINCT al.account_id, al.service, al.name, al.type, 'correspondent' FROM m83_al5 al
    WHERE EXISTS (SELECT 1 FROM m83_corule c WHERE c.al_id = al.id AND c.fate IN ('name', 'domain'))
      OR EXISTS (SELECT 1 FROM m83_out2 o WHERE o.final = 'correspondent' AND o.account_id = al.account_id
        AND o.t_name = al.name)`,
  );
  // A name the account already has, or two labels the migration writes under one name.
  def(
    'm83_collision',
    `SELECT n.account_id, n.name, n.level, 'taken' AS why FROM m83_new n
    WHERE EXISTS (SELECT 1 FROM labels l WHERE l.account_id = n.account_id AND l.name = n.name)
  UNION
  SELECT account_id, name, NULL, 'twice' FROM m83_new GROUP BY account_id, name HAVING COUNT(*) > 1`,
  );

  // A zone right with no label to go to: its account's lists differ, or name nothing. A root
  // qualified right for a label reused: dropped when that label already holds the action
  // (`held`) or a mission picks it without the root (`widens`), else moved there (`reused`).
  def(
    'm83_out3',
    `SELECT o.*,
    CASE WHEN o.final = 'zone' AND EXISTS (SELECT 1 FROM m83_zdiffer d WHERE d.account_id = o.account_id
        AND d.label = o.t_name AND d.type = o.t_type) THEN 'zone-lists-differ'
      WHEN o.final = 'zone' AND NOT EXISTS (SELECT 1 FROM m83_new n WHERE n.account_id = o.account_id
        AND n.name = o.t_name AND n.level = o.t_type) THEN 'zone-no-list'
      WHEN o.final = 'qualified' AND u.label_id IS NOT NULL THEN CASE
        WHEN EXISTS (SELECT 1 FROM m83_out2 h WHERE h.label_id = u.label_id AND h.output = 'A'
          AND h.new_id = o.new_id AND h.final IN ('kept', 'renamed', 'qualified-kept')) THEN 'qualified-held'
        WHEN EXISTS (SELECT 1 FROM mission_labels ml WHERE ml.label_id = u.label_id
          AND NOT EXISTS (SELECT 1 FROM mission_labels m2 WHERE m2.mission_id = ml.mission_id
            AND m2.account_id = ml.account_id AND m2.label_id = o.label_id)) THEN 'qualified-widens'
        ELSE 'qualified-reused' END
      ELSE o.final END AS fate,
    u.label_id AS reuse_id
  FROM m83_out2 o
  LEFT JOIN m83_reuse u ON u.account_id = o.account_id AND u.name = o.t_name AND u.level = o.t_type`,
  );

  // Option S1 (Renaud, 2026-12-23): a mission picking the root but not the label reused its
  // root qualified rights go to (moved there, or dropped as the label holds the action) picks
  // that label too, `covered`, only when every right the label keeps is matched by one of those
  // root rights of the same action no wider (gate no more open, quota no larger, period no
  // shorter): the mission then reaches through it only what the root gave it on the qualifier's
  // resources. Otherwise it loses them, as without S1. Not for `qualified-widens`, whose rights
  // drop for every mission.
  def(
    'm83_s1',
    `SELECT DISTINCT ml.mission_id, ml.account_id, o.service, o.reuse_id,
    CASE WHEN NOT EXISTS (SELECT 1 FROM m83_out2 h WHERE h.label_id = o.reuse_id AND h.output = 'A'
        AND h.final IN ('kept', 'renamed', 'qualified-kept')
        AND NOT EXISTS (SELECT 1 FROM m83_out3 r WHERE r.reuse_id = o.reuse_id AND r.output = 'A'
          AND r.fate IN ('qualified-reused', 'qualified-held') AND r.new_id = h.new_id
          AND (r.gate = 'auto' OR h.gate = 'approval') AND h.quota <= r.quota
          AND h.period_seconds >= r.period_seconds))
      THEN 1 ELSE 0 END AS covered
  FROM m83_out3 o JOIN mission_labels ml ON ml.label_id = o.label_id
  WHERE o.output = 'A' AND o.fate IN ('qualified-reused', 'qualified-held')
    AND NOT EXISTS (SELECT 1 FROM mission_labels m2 WHERE m2.mission_id = ml.mission_id
      AND m2.account_id = ml.account_id AND m2.label_id = o.reuse_id)`,
  );

  // Who picks a zone label: a mission that picked a label holding one of its rights, and only
  // when each label of the zone type's parent it picks with a right held one (else it would
  // reach the zone from a parent that never could): otherwise left out, named by id.
  def(
    'm83_zpick',
    `SELECT DISTINCT ml.mission_id, ml.account_id, o.service, o.t_name AS name, o.t_type AS level,
    CASE WHEN EXISTS (
      SELECT 1 FROM mission_labels ml2 JOIN m83_lab l2 ON l2.label_id = ml2.label_id
      JOIN m83_type t ON t.service = o.service AND t.type = o.t_type
      WHERE ml2.mission_id = ml.mission_id AND ml2.account_id = ml.account_id
        AND (CASE WHEN l2.fold = 1 THEN 'root' ELSE l2.level END) = t.parent_level
        AND EXISTS (SELECT 1 FROM m83_out3 h WHERE h.label_id = l2.label_id
          AND ((h.output = 'A' AND h.fate IN ('kept', 'renamed', 'qualified-kept')) OR (h.output = 'B' AND h.fate = 'zone')))
        AND NOT EXISTS (SELECT 1 FROM m83_out3 h WHERE h.label_id = l2.label_id AND h.output = 'B'
          AND h.fate = 'zone' AND h.t_name = o.t_name AND h.t_type = o.t_type)
    ) THEN 1 ELSE 0 END AS left_out
  FROM m83_out3 o JOIN mission_labels ml ON ml.label_id = o.label_id
  WHERE o.output = 'B' AND o.fate = 'zone'`,
  );

  // ── The fold onto the root (Gmail's mailbox labels) ───────────────────────────────
  // The effective rights of each label folding: its own, in level, merged strictest.
  def(
    'm83_feff',
    `SELECT o.label_id, o.account_id, o.service, o.new_id, ${STRICTEST}
  FROM m83_out3 o WHERE (o.fold = 1 OR o.froot = 1) AND o.output = 'A' AND o.fate IN ('kept', 'renamed', 'qualified-kept')
  GROUP BY o.label_id, o.account_id, o.service, o.new_id`,
  );
  // The folding labels with an effective right, and the missions that pick one.
  def('m83_fne', `SELECT DISTINCT label_id, account_id, service FROM m83_feff`);
  def(
    'm83_fmission',
    `SELECT DISTINCT ml.mission_id, ml.account_id
  FROM mission_labels ml JOIN m83_fne n ON n.label_id = ml.label_id`,
  );
  // An action every such mission held, on each folding label with rights it picks: the folded
  // root grants it, the strictest. No such mission: what every label with rights held.
  def(
    'm83_fgrant',
    `SELECT e.account_id, e.service, e.new_id,
    CASE WHEN MAX(e.gate = 'approval') = 1 THEN 'approval' ELSE 'auto' END AS gate,
    MIN(e.quota) AS quota, MAX(e.period_seconds) AS period_seconds
  FROM m83_feff e
  WHERE CASE
    WHEN EXISTS (SELECT 1 FROM m83_fmission m WHERE m.account_id = e.account_id) THEN
      NOT EXISTS (
        SELECT 1 FROM m83_fmission m JOIN mission_labels ml ON ml.mission_id = m.mission_id
        JOIN m83_fne n ON n.label_id = ml.label_id
        WHERE m.account_id = e.account_id
          AND NOT EXISTS (SELECT 1 FROM m83_feff e2 WHERE e2.label_id = n.label_id AND e2.new_id = e.new_id))
      AND e.label_id IN (SELECT ml.label_id FROM mission_labels ml JOIN m83_fmission m
        ON m.mission_id = ml.mission_id AND m.account_id = e.account_id)
    ELSE NOT EXISTS (
      SELECT 1 FROM m83_fne n WHERE n.account_id = e.account_id
        AND NOT EXISTS (SELECT 1 FROM m83_feff e2 WHERE e2.label_id = n.label_id AND e2.new_id = e.new_id))
    END
  GROUP BY e.account_id, e.service, e.new_id`,
  );
  // A mission picking only folding labels without rights does not pick the folded root.
  def(
    'm83_fleft',
    `SELECT DISTINCT ml.mission_id, ml.account_id, l.service
  FROM mission_labels ml JOIN m83_lab l ON l.label_id = ml.label_id
  WHERE (l.fold = 1 OR l.froot = 1)
    AND NOT EXISTS (SELECT 1 FROM m83_fmission m WHERE m.mission_id = ml.mission_id AND m.account_id = ml.account_id)`,
  );
  // The fold's guard: one resource at the fold level per account.
  def(
    'm83_fmany',
    `SELECT r.account_id, COUNT(*) AS n FROM m83_res r
  JOIN m83_fold f ON f.service = r.service AND f.level = r.level
  GROUP BY r.account_id HAVING COUNT(*) > 1`,
  );

  // ── Guards: the migration stops on what it cannot place ───────────────────────────
  def(
    'm83_unknown_level',
    `SELECT l.account_id, 'label' AS what, l.level FROM m83_lab l
    WHERE coalesce(l.builtin, '') <> 'root'
      AND NOT EXISTS (SELECT 1 FROM m83_type t WHERE t.service = l.service AND t.type = l.level)
  UNION ALL
  SELECT r.account_id, 'resource', r.level FROM m83_res r
    WHERE r.level IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM m83_type t WHERE t.service = r.service AND t.type = r.level)`,
  );
  def(
    'm83_root_label',
    `SELECT l.account_id, l.label_id FROM m83_lab l JOIN m83_plugin p ON p.service = l.service
  WHERE l.builtin IS NULL AND p.multi = 1 AND l.level = p.root AND l.fold = 0`,
  );
  return defs;
}

/** The definitions as one WITH clause, for the dry-run report's SELECTs. */
export function withDefinitions(inputs: Migration0083Inputs): string {
  const defs = definitions(inputs);
  const parts = defs.map((d) =>
    d.recursive ? `${d.name}(${d.recursive.join(', ')}) AS (${d.sql})` : `${d.name} AS (${d.sql})`,
  );
  return `WITH RECURSIVE\n${parts.join(',\n')}\n`;
}
