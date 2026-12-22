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
import type { Migration0083Inputs } from '../migration-0083/inputs';
import type { Count, MigrationReport, ReportLine, Rows } from './report-lines';

let prefix: string | null = null;
/**
 * The migration's SELECTs, as a WITH clause, from the frozen inputs bundled with the command
 * (the image traces only `migrations/*.sql`).
 */
const W = (): string => (prefix ??= withDefinitions(frozen as Migration0083Inputs));

/** The fates of a stored right the report names, by the line it goes on. */
const FATES: Readonly<Record<string, string>> = {
  kept: 'rights kept',
  renamed: 'rights renamed',
  tombe: 'rights dropped (tombe)',
  unlabelled: 'rights held through unlabelled, dropped',
  'out-of-level': 'rights outside their label level, dropped',
  'qualified-narrow': 'qualified rights on a narrower label, dropped',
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
  for (const r of rows(`${w}SELECT service, output, fate, COUNT(*) AS n FROM m83_out3
    GROUP BY service, output, fate ORDER BY service, output, fate`)) {
    const fate = String(r.fate);
    // Output B of a zone id that tombe on its label is counted once, on its zone line.
    if (r.output === 'B' && !fate.startsWith('zone')) continue;
    push(`${String(r.service)} ${FATES[fate] ?? `rights ${fate}`}`, num(r.n));
  }
  for (const r of rows(`${w}SELECT service, COUNT(*) AS n FROM (
      SELECT service, label_id, new_id FROM m83_out3
      WHERE output = 'A' AND fate IN ('kept', 'renamed') GROUP BY service, label_id, new_id HAVING COUNT(*) > 1)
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
  for (const r of rows(`${w}SELECT DISTINCT service, name, mission_id FROM m83_zpick z
      WHERE left_out = 1 ORDER BY service, name, mission_id`)) {
    push(
      `${String(r.service)} left out of zone label ${String(r.name)}: mission ${String(r.mission_id)}`,
      1,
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
        `${w}SELECT account_id, risk_id FROM m83_out3 WHERE fate = 'unknown' ORDER BY account_id, risk_id`,
      ).map(
        (r) =>
          `account ${String(r.account_id)}: a right on ${String(r.risk_id)}, an id no table and no action knows`,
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
      ...rows(`${w}SELECT account_id, name FROM m83_collision ORDER BY account_id, name`).map(
        (r) => `account ${String(r.account_id)}: the label name ${String(r.name)} is already taken`,
      ),
    ];
  },
};
