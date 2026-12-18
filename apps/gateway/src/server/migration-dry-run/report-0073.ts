/**
 * Migration 0073 (every label stores its type, each type has Unsorted) in a dry run: no label,
 * rule, right or pick may be lost (handbook labels-migration, "Unsorted, the label of what no
 * rule places").
 */
import { valueOf, type MigrationReport, type ReportLine } from './report-lines';

const LABELS = "labels, root and the users' labels";
export const RULES = 'rules';
const RIGHTS = 'rights on labels';
const PICKS = 'labels missions pick';
const UNSORTED = 'Unsorted labels, one per account and type';

/** A count that fell: something a user wrote, lost on the way (a rule lost widens). */
export const formatCount = (n: number): string => String(n);

export function lost(before: readonly ReportLine[], after: readonly ReportLine[], label: string) {
  const [was, is] = [valueOf(before, label), valueOf(after, label)];
  return is < was ? [`${label}: ${formatCount(was)} before, ${formatCount(is)} after`] : [];
}

/**
 * Migration 0073: every label stores its type, root is stored as root, each type gets Unsorted.
 * Nothing a user wrote may be lost: labels, rules, rights, picks.
 */
export const REPORT_0073: MigrationReport = {
  version: 73,
  before: (count) => [
    {
      label: LABELS,
      value: count("SELECT COUNT(*) AS n FROM labels WHERE builtin IS NULL OR builtin = 'account'"),
    },
    { label: RULES, value: count('SELECT COUNT(*) AS n FROM label_rules') },
    { label: RIGHTS, value: count('SELECT COUNT(*) AS n FROM label_rights') },
    { label: PICKS, value: count('SELECT COUNT(*) AS n FROM mission_labels') },
  ],
  after: (count) => [
    {
      label: LABELS,
      value: count("SELECT COUNT(*) AS n FROM labels WHERE builtin IS NULL OR builtin = 'root'"),
    },
    { label: RULES, value: count('SELECT COUNT(*) AS n FROM label_rules') },
    { label: RIGHTS, value: count('SELECT COUNT(*) AS n FROM label_rights') },
    { label: PICKS, value: count('SELECT COUNT(*) AS n FROM mission_labels') },
    {
      label: UNSORTED,
      value: count("SELECT COUNT(*) AS n FROM labels WHERE builtin = 'unsorted'"),
    },
  ],
  stopped: (before, after) => [LABELS, RULES, RIGHTS, PICKS].flatMap((l) => lost(before, after, l)),
};
