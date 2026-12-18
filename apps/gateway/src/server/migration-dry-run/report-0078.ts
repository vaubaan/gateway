/**
 * Migration 0078 (a resource lands where the rules put it) in a dry run: the holds per state and
 * the held resources before; after, the rules into Unsorted and the resources an exact rule keeps
 * there. Each hold becomes one exact rule into Unsorted, so no held resource enters a label: the
 * rules written must number the holds, or it stops (the migration's own guard stops it before,
 * on a hold whose type has no Unsorted label).
 */
import { valueOf, type Count, type MigrationReport, type ReportLine } from './report-lines';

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

export const REPORT_0078: MigrationReport = {
  version: 78,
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
