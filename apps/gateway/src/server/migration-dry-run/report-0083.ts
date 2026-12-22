/**
 * Migration 0083 (the rights of the SDK 6 plugins, lot 7 step 9) in a dry run. Its lines come
 * from the very SELECTs the migration runs (`migration-0083/generate.ts`, read as one WITH
 * clause), per plugin: what becomes of each stored right (kept, renamed, tombe, unlabelled, out
 * of level, qualified on a narrower label, merged with an old id missing, moved to a qualifier,
 * correspondent or zone label), the types moved, the labels written, the correspondent patterns
 * not converted (by their shape, never their value), the webmail entries to sort by hand, the
 * zone lists that differ between parents, the rights the fold reduced, and the missions left
 * out (by id). Nothing passes in silence: a right no category takes stops the migration, and so
 * does an id or a type it does not know (`blocked`, which names the account by its id).
 */
import frozen from '../../../migrations/inputs/0083/inputs.json' with { type: 'json' };
import { withDefinitions } from '../migration-0083/generate';
import { rootOf, type Migration0083Inputs } from '../migration-0083/inputs';
import type { Count, MigrationReport, ReportLine, Rows } from './report-lines';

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

let served: string | null = null;
/** The WITH clause, and `m83_served5 (service, action, level)` after it. */
const WS = (): string =>
  (served ??= `${W().trimEnd()},\nm83_served5(service, action, level) AS (VALUES\n    ${servedLevels(
    frozen as Migration0083Inputs,
  )
    .map((r) => `(${r.map(quote).join(', ')})`)
    .join(',\n    ')})\n`);

/** The rights 0083 drops that let calls pass in 5.x, by the line they go on. */
const SERVED_FATES: Readonly<Record<string, string>> = {
  'out-of-level': 'outside their label level',
  'qualified-narrow': 'qualified on a narrower label',
};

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

function lines(rows: Rows): ReportLine[] {
  const w = W();
  const out: ReportLine[] = [];
  const push = (label: string, value: number) => {
    if (value !== 0) out.push({ label, value });
  };
  for (const r of rows(`SELECT COUNT(*) AS n FROM label_rights`)) {
    push('rights stored before 0083, every account', num(r.n));
  }
  for (const r of rows(`${w}SELECT service, output, fate, COUNT(*) AS n FROM m83_out3
    GROUP BY service, output, fate ORDER BY service, output, fate`)) {
    const fate = String(r.fate);
    // Output B of a zone id that tombe on its label is counted once, on its zone line.
    if (r.output === 'B' && !fate.startsWith('zone')) continue;
    push(`${String(r.service)} ${FATES[fate] ?? `rights ${fate}`}`, num(r.n));
  }
  for (const r of rows(`${w}SELECT service, COUNT(*) AS n FROM (
      SELECT service, label_id, new_id FROM m83_out3
      WHERE output = 'A' AND fate IN ('kept', 'renamed', 'qualified-kept') GROUP BY service, label_id, new_id HAVING COUNT(*) > 1)
    GROUP BY service ORDER BY service`)) {
    push(`${String(r.service)} rights merged into one, the strictest`, num(r.n));
  }
  for (const r of rows(`${w}SELECT l.service, COUNT(*) AS n FROM m83_lab l
      JOIN labels x ON x.id = l.label_id WHERE x.level <> l.level GROUP BY l.service ORDER BY l.service`)) {
    push(`${String(r.service)} labels moved to their SDK 6 type`, num(r.n));
  }
  for (const r of rows(`${w}SELECT service, COUNT(*) AS n FROM m83_res
      WHERE level_stored IS NOT NULL AND level <> level_stored GROUP BY service ORDER BY service`)) {
    push(`${String(r.service)} resources moved to their SDK 6 type`, num(r.n));
  }
  for (const r of rows(`${w}SELECT service, type IS NOT NULL AS typed, COUNT(*) AS n FROM m83_typed
      GROUP BY service, typed ORDER BY service, typed DESC`)) {
    push(
      num(r.typed) === 1
        ? `${String(r.service)} resources stored without a type, typed by 0083`
        : `${String(r.service)} resources stored without a type 0083 cannot tell, left without one: refused until their next discovery`,
      num(r.n),
    );
  }
  for (const r of rows(`${w}SELECT service, field, COUNT(*) AS n FROM m83_mfill
      GROUP BY service, field ORDER BY service, field`)) {
    push(
      `${String(r.service)} resources given their ${String(r.field)} field from their metadata`,
      num(r.n),
    );
  }
  for (const r of rows(`${w}SELECT service, made_for, COUNT(*) AS n FROM m83_new
      GROUP BY service, made_for ORDER BY service, made_for`)) {
    push(`${String(r.service)} ${String(r.made_for)} labels written`, num(r.n));
  }
  for (const r of rows(`${w}SELECT service, fate, COUNT(*) AS n FROM m83_corule
      WHERE fate IN ('name', 'domain') GROUP BY service, fate ORDER BY service, fate`)) {
    push(
      `${String(r.service)} correspondent ${r.fate === 'name' ? 'addresses' : '@domains'} converted to rules`,
      num(r.n),
    );
  }
  const shapes = new Map<string, number>();
  for (const r of rows(`${w}SELECT service, source FROM m83_corule WHERE fate = 'not-converted'`)) {
    const key = `${String(r.service)} correspondent patterns not converted, shape ${shapeOf(String(r.source))}`;
    shapes.set(key, (shapes.get(key) ?? 0) + 1);
  }
  for (const [label, n] of [...shapes].sort()) push(label, n);
  for (const r of rows(`${w}SELECT service, account_id, COUNT(*) AS n FROM (
      SELECT service, account_id FROM m83_corule WHERE fate = 'webmail'
      UNION ALL SELECT service, account_id FROM m83_zentry2 WHERE fate = 'webmail')
    GROUP BY service, account_id ORDER BY service, account_id`)) {
    push(
      `${String(r.service)} webmail entries to sort by hand: account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  for (const r of rows(`${w}SELECT service, account_id, COUNT(*) AS n FROM m83_zentry2
      WHERE fate = 'not-converted' GROUP BY service, account_id ORDER BY service, account_id`)) {
    push(
      `${String(r.service)} zone entries not converted: account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  for (const r of rows(`${w}SELECT service, account_id, COUNT(*) AS n FROM m83_zdiffer
      GROUP BY service, account_id ORDER BY service, account_id`)) {
    push(
      `${String(r.service)} zone lists differing between parents: account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  for (const r of rows(`${w}SELECT service, level, mission_id, COUNT(DISTINCT name) AS n FROM m83_zpick z
      WHERE left_out = 1 GROUP BY service, level, mission_id ORDER BY service, level, mission_id`)) {
    push(
      `${String(r.service)} zone labels of type ${String(r.level)} left out: mission ${String(r.mission_id)}`,
      num(r.n),
    );
  }
  // Each right 0083 drops that let calls pass on alpha.54, by the mission picking its label.
  const ws = WS();
  const servedDrops = `SELECT o.service, o.account_id, o.label_id, o.fate FROM m83_out3 o
      JOIN m83_served5 s ON s.service = o.service AND s.action = o.new_id
      WHERE o.output = 'A' AND o.fate IN ('out-of-level', 'qualified-narrow')
        AND coalesce(o.builtin, '') <> 'unsorted'
        AND (CASE WHEN o.fold = 1 OR o.froot = 1 THEN 'root' ELSE o.level END) = s.level`;
  for (const r of rows(`${ws}SELECT d.service, d.fate, COUNT(*) AS n FROM (${servedDrops}) d
      GROUP BY d.service, d.fate ORDER BY d.service, d.fate`)) {
    push(
      `${String(r.service)} rights that served in 5.x and drop, ${SERVED_FATES[String(r.fate)] ?? String(r.fate)}`,
      num(r.n),
    );
  }
  for (const r of rows(`${ws}SELECT d.service, d.fate, ml.mission_id, d.account_id, COUNT(*) AS n
      FROM (${servedDrops}) d JOIN mission_labels ml ON ml.label_id = d.label_id
      GROUP BY d.service, d.fate, ml.mission_id, d.account_id
      ORDER BY d.service, d.fate, ml.mission_id, d.account_id`)) {
    push(
      `${String(r.service)} rights that served in 5.x and drop, ${SERVED_FATES[String(r.fate)] ?? String(r.fate)}: mission ${String(r.mission_id)}, account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  // A root qualified right for a label reused: the missions picking the root that end
  // without it on that label (all of them when it drops, those not picking the label else).
  for (const r of rows(`${w}SELECT o.service, o.fate, ml.mission_id, o.account_id, COUNT(*) AS n
      FROM m83_out3 o JOIN mission_labels ml ON ml.label_id = o.label_id
      WHERE o.output = 'A' AND o.fate IN ('qualified-reused', 'qualified-held', 'qualified-widens')
        AND (o.fate = 'qualified-widens' OR NOT EXISTS (SELECT 1 FROM mission_labels m2
          WHERE m2.mission_id = ml.mission_id AND m2.account_id = ml.account_id
            AND m2.label_id = o.reuse_id))
      GROUP BY o.service, o.fate, ml.mission_id, o.account_id
      ORDER BY o.service, o.fate, ml.mission_id, o.account_id`)) {
    push(
      `${String(r.service)} root qualified rights a mission loses, ${String(r.fate).slice('qualified-'.length)}: mission ${String(r.mission_id)}, account ${String(r.account_id)}`,
      num(r.n),
    );
  }
  for (const r of rows(`${w}SELECT e.service, COUNT(*) AS n FROM m83_feff e
      WHERE NOT EXISTS (SELECT 1 FROM m83_fgrant g WHERE g.account_id = e.account_id AND g.new_id = e.new_id)
      GROUP BY e.service ORDER BY e.service`)) {
    push(`${String(r.service)} rights reduced by the fold`, num(r.n));
  }
  for (const r of rows(
    `${w}SELECT DISTINCT service, mission_id FROM m83_fleft ORDER BY service, mission_id`,
  )) {
    push(`${String(r.service)} left out of the folded root: mission ${String(r.mission_id)}`, 1);
  }
  return out;
}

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
  blocked: (rows: Rows): string[] => {
    const w = W();
    return [
      ...rows(
        `${w}SELECT account_id, risk_id, COUNT(DISTINCT label_id) AS n FROM m83_out3
          WHERE fate = 'unknown' AND output = 'A' GROUP BY account_id, risk_id ORDER BY account_id, risk_id`,
      ).map(
        (r) =>
          `account ${String(r.account_id)}: a right on ${String(r.risk_id)}, an id no table and no action knows, on ${String(r.n)} label${num(r.n) === 1 ? '' : 's'}`,
      ),
      ...rows(
        `${w}SELECT account_id, COUNT(*) AS n FROM m83_out3 WHERE fate IS NULL GROUP BY account_id`,
      ).map((r) => `account ${String(r.account_id)}: ${String(r.n)} rights no category takes`),
      ...rows(`${w}SELECT account_id, what, level, COUNT(*) AS n FROM m83_unknown_level
          GROUP BY account_id, what, level ORDER BY account_id`).map(
        (r) =>
          `account ${String(r.account_id)}: ${String(r.n)} ${String(r.what)}s at the type ${String(r.level)}, which its plugin lacks`,
      ),
      ...rows(
        `${w}SELECT account_id, COUNT(*) AS n FROM m83_root_label GROUP BY account_id ORDER BY account_id`,
      ).map(
        (r) =>
          `account ${String(r.account_id)}: ${String(r.n)} user labels at the root type of its plugin`,
      ),
      ...rows(`${w}SELECT account_id, n FROM m83_fmany ORDER BY account_id`).map(
        (r) =>
          `account ${String(r.account_id)}: ${String(r.n)} resources at the level its labels fold from`,
      ),
      ...rows(
        `${w}SELECT account_id, level, COUNT(DISTINCT name) AS n FROM m83_collision WHERE why = 'taken'
          GROUP BY account_id, level ORDER BY account_id, level`,
      ).map((r) => {
        const one = num(r.n) === 1;
        return `account ${String(r.account_id)}: ${String(r.n)} ${String(r.level)} label name${one ? '' : 's'} the migration writes already taken: rename the account's label${one ? '' : 's'} of ${one ? 'that name' : 'those names'} before the update`;
      }),
      ...rows(
        `${w}SELECT account_id, COUNT(DISTINCT name) AS n FROM m83_collision WHERE why = 'twice'
          GROUP BY account_id ORDER BY account_id`,
      ).map(
        (r) =>
          `account ${String(r.account_id)}: ${String(r.n)} label name${num(r.n) === 1 ? '' : 's'} the migration would write twice`,
      ),
    ];
  },
};
