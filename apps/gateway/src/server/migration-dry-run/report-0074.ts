/**
 * Migration 0074 (a rule into no label points at the Unsorted of its type) in a dry run: no rule
 * may be lost, and every rule into no label must point at Unsorted after (risk model §4.7).
 */
import { valueOf, type MigrationReport } from './report-lines';
import { formatCount, lost, RULES } from './report-0073';

const RULES_IN_NO_LABEL = 'rules in no label';
const RULES_INTO_UNSORTED = 'rules into Unsorted';

/**
 * Migration 0074: a rule into no label points at the Unsorted of its type, copied once per other
 * type of a two-type account. No rule may be lost: each one keeps what it matches out of the
 * rules below it.
 */
export const REPORT_0074: MigrationReport = {
  version: 74,
  before: (count) => [
    { label: RULES, value: count('SELECT COUNT(*) AS n FROM label_rules') },
    {
      label: RULES_IN_NO_LABEL,
      value: count('SELECT COUNT(*) AS n FROM label_rules WHERE label_id IS NULL'),
    },
  ],
  after: (count) => [
    { label: RULES, value: count('SELECT COUNT(*) AS n FROM label_rules') },
    {
      label: RULES_INTO_UNSORTED,
      value: count(
        `SELECT COUNT(*) AS n FROM label_rules r JOIN labels l ON l.id = r.label_id
         WHERE l.builtin = 'unsorted'`,
      ),
    },
  ],
  stopped: (before, after) => [
    ...lost(before, after, RULES),
    ...(valueOf(after, RULES_INTO_UNSORTED) < valueOf(before, RULES_IN_NO_LABEL)
      ? [
          `${RULES_IN_NO_LABEL}: ${formatCount(valueOf(before, RULES_IN_NO_LABEL))} before, ` +
            `${formatCount(valueOf(after, RULES_INTO_UNSORTED))} into Unsorted after`,
        ]
      : []),
  ],
};
