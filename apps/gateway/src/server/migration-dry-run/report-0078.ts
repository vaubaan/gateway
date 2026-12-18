/**
 * Migration 0078 (a resource lands where the rules put it) in a dry run: the holds per state and
 * the held resources before; after, the rules into Unsorted and the resources an exact rule keeps
 * there. Each hold becomes one exact rule into Unsorted, so no held resource enters a label: the
 * rules written must number the holds, or it stops. A hold whose type has no Unsorted label, on
 * which the migration's own guard would stop the start, stops the dry run before 0078 runs,
 * naming the account, the type and the count (`blocked`).
 */
import {
  valueOf,
  type Count,
  type MigrationReport,
  type ReportLine,
  type Rows,
} from './report-lines';

const STATES = ['never', 'asked', 'refused'] as const;

const HELD = 'held resources';
const RULES_INTO_UNSORTED = 'rules into Unsorted';
const KEPT_BY_EXACT_RULE = 'resources an exact rule keeps in Unsorted';

const INTO_UNSORTED = `SELECT COUNT(*) AS n FROM label_rules lr
  JOIN labels u ON u.id = lr.label_id AND u.builtin = 'unsorted'`;

/** Live resources named exactly by a one-condition rule into their account's Unsorted label. */
const KEPT = `SELECT COUNT(DISTINCT r.id) AS n FROM account_resources r
  JOIN label_rules lr ON lr.account_id = r.account_id
  JOIN labels u ON u.id = lr.label_id AND u.builtin = 'unsorted'
  JOIN label_rule_conditions c ON c.rule_id = lr.id AND c.negated = 0
  WHERE r.stale_since IS NULL
    AND (SELECT COUNT(*) FROM label_rule_conditions o WHERE o.rule_id = lr.id) = 1
    AND ((c.field = 'name' AND lower(c.glob) = lower(r.display_name))
      OR (c.field = 'identifier' AND lower(c.glob) = lower(r.ref)))`;

/**
 * The holds the migration's guard stops on, per account and type: a held resource whose account
 * has no Unsorted label of its type (its own level, else the level of the label it was held out
 * of), exactly as 0078 picks the label.
 */
const WITHOUT_UNSORTED = `SELECT h.account_id AS account, COALESCE(r.level, l.level) AS type,
    COUNT(*) AS n
  FROM resource_holds h
  JOIN account_resources r ON r.id = h.resource_id
  JOIN labels l ON l.id = h.label_id
  WHERE NOT EXISTS (SELECT 1 FROM labels u
    WHERE u.account_id = h.account_id AND u.builtin = 'unsorted'
      AND u.level = COALESCE(r.level, l.level))
  GROUP BY 1, 2 ORDER BY 1, 2`;

export const REPORT_0078: MigrationReport = {
  version: 78,
  blocked: (rows: Rows) =>
    rows(WITHOUT_UNSORTED).map(
      (row) =>
        `account ${String(row.account)}: ${Number(row.n)} held resource(s) of type ` +
        `${row.type === null ? '(none)' : String(row.type)} with no Unsorted label of that type ` +
        '(the migration would stop the start; handbook gateway-release-and-migration)',
    ),
  before: (count: Count): ReportLine[] => [
    ...STATES.map((state) => ({
      label: `holds ${state}`,
      value: count('SELECT COUNT(*) AS n FROM resource_holds WHERE state = ?', state),
    })),
    { label: HELD, value: count('SELECT COUNT(*) AS n FROM resource_holds') },
    { label: RULES_INTO_UNSORTED, value: count(INTO_UNSORTED) },
    { label: KEPT_BY_EXACT_RULE, value: count(KEPT) },
  ],
  after: (count: Count): ReportLine[] => [
    { label: RULES_INTO_UNSORTED, value: count(INTO_UNSORTED) },
    { label: KEPT_BY_EXACT_RULE, value: count(KEPT) },
  ],
  stopped: (before, after) => {
    const held = valueOf(before, HELD);
    const written = valueOf(after, RULES_INTO_UNSORTED) - valueOf(before, RULES_INTO_UNSORTED);
    return written === held
      ? []
      : [`${HELD}: ${held} before, ${written} exact rules into Unsorted written`];
  },
};
