/**
 * Migration 0085 (a write on a protected GitHub branch is an action of its own, GitHub 9.0.0)
 * in a dry run: the GitHub labels holding `github.branch-write`, those holding
 * `github.protected-branch-write` with it and without it, and every right, before and after.
 *
 * It only adds the new action, with the branch write's ask, limit and period, to a label that
 * holds the branch write and may hold a protected branch. A label holding the new action
 * without the branch write after, beyond those before, would widen an access: it stops it; so
 * does a right that appears or goes other than the new action's. The labels holding the branch
 * write left without the new action are its decided loss: from the update they write working
 * branches only, never one GitHub protects, the default branch or a branch not listed yet.
 */
import { valueOf, type Count, type MigrationReport, type ReportLine } from './report-lines';

const WRITERS = 'GitHub labels holding github.branch-write';
const WITH_BOTH = 'GitHub labels holding github.protected-branch-write and github.branch-write';
const WITHOUT_WRITE =
  'GitHub labels holding github.protected-branch-write without github.branch-write';
const NARROWED = 'GitHub labels holding github.branch-write without github.protected-branch-write';
const RIGHTS = 'label rights';

const GITHUB_LABELS_HOLDING = (risk: string) =>
  `SELECT l.id FROM labels l JOIN accounts a ON a.id = l.account_id
     JOIN label_rights g ON g.label_id = l.id
     WHERE a.service = 'github' AND g.risk_id = '${risk}'`;

const WRITE = GITHUB_LABELS_HOLDING('github.branch-write');
const PROTECTED = GITHUB_LABELS_HOLDING('github.protected-branch-write');

function lines(count: Count): ReportLine[] {
  return [
    { label: WRITERS, value: count(`SELECT COUNT(*) AS n FROM (${WRITE})`) },
    {
      label: WITH_BOTH,
      value: count(`SELECT COUNT(*) AS n FROM (${PROTECTED}) WHERE id IN (${WRITE})`),
    },
    {
      label: WITHOUT_WRITE,
      value: count(`SELECT COUNT(*) AS n FROM (${PROTECTED}) WHERE id NOT IN (${WRITE})`),
    },
    {
      label: NARROWED,
      value: count(`SELECT COUNT(*) AS n FROM (${WRITE}) WHERE id NOT IN (${PROTECTED})`),
    },
    { label: RIGHTS, value: count('SELECT COUNT(*) AS n FROM label_rights') },
  ];
}

export const REPORT_0085: MigrationReport = {
  version: 85,
  before: lines,
  after: lines,
  stopped: (before, after) => {
    const reasons: string[] = [];
    if (valueOf(after, WITHOUT_WRITE) > valueOf(before, WITHOUT_WRITE)) {
      reasons.push(
        `${WITHOUT_WRITE}: ${valueOf(before, WITHOUT_WRITE)} before, ${valueOf(after, WITHOUT_WRITE)} after`,
      );
    }
    if (valueOf(after, WRITERS) !== valueOf(before, WRITERS)) {
      reasons.push(
        `${WRITERS}: ${valueOf(before, WRITERS)} before, ${valueOf(after, WRITERS)} after`,
      );
    }
    // Every right added is a new action's on a label already holding the branch write.
    const added = valueOf(after, WITH_BOTH) - valueOf(before, WITH_BOTH);
    const rights = valueOf(after, RIGHTS) - valueOf(before, RIGHTS);
    if (rights !== added) {
      reasons.push(
        `${RIGHTS}: ${valueOf(before, RIGHTS)} before, ${valueOf(after, RIGHTS)} after, where ${added} protected-branch writes were added`,
      );
    }
    return reasons;
  },
  losses: (_before, after) =>
    valueOf(after, NARROWED) > 0
      ? [`${NARROWED} (they write working branches only): ${valueOf(after, NARROWED)}`]
      : [],
};
