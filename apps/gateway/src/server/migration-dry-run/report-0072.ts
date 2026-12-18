/**
 * Migration 0072 (bells) in a dry run: the users rung after are exactly the users notified
 * before — the validators named who are still active users of the account, or every active user
 * when none of them is — and every account with an active user keeps a bell lit (ADR
 * a-bell-per-account-and-user-rings-any-user-answers; P761).
 */
import { valueOf, type Count, type MigrationReport, type ReportLine } from './report-lines';

/** The active users of each account. */
const ACTIVE_USERS = `
  SELECT au.account_id, au.user_id FROM account_users au
  JOIN users u ON u.id = au.user_id AND u.status = 'active'`;

/** Who the old rule notified: the named validators still active users, else every active user. */
const NOTIFIED_BEFORE = `
  WITH active AS (${ACTIVE_USERS}),
  named AS (
    SELECT a.account_id, a.user_id FROM active a
    JOIN account_validators v ON v.account_id = a.account_id AND v.user_id = a.user_id
      AND v.principal_kind = 'user')
  SELECT COUNT(*) AS n FROM active a
  WHERE EXISTS (SELECT 1 FROM named n WHERE n.account_id = a.account_id AND n.user_id = a.user_id)
     OR NOT EXISTS (SELECT 1 FROM named n WHERE n.account_id = a.account_id)`;

const RUNG = 'account and user pairs rung';
const SILENT = 'accounts with a user and no bell lit';

export const REPORT_0072: MigrationReport = {
  version: 72,
  before: (count: Count): ReportLine[] => [
    { label: RUNG, value: count(NOTIFIED_BEFORE) },
    {
      label: 'accounts with validators named',
      value: count(
        `SELECT COUNT(DISTINCT account_id) AS n FROM account_validators WHERE principal_kind = 'user'`,
      ),
    },
  ],
  after: (count: Count): ReportLine[] => [
    {
      label: RUNG,
      value: count(
        `SELECT COUNT(*) AS n FROM account_users au
         JOIN users u ON u.id = au.user_id AND u.status = 'active' WHERE au.bell = 1`,
      ),
    },
    {
      label: SILENT,
      value: count(
        `SELECT COUNT(DISTINCT a.account_id) AS n FROM (${ACTIVE_USERS}) a
         WHERE NOT EXISTS (SELECT 1 FROM account_users o JOIN users u ON u.id = o.user_id
           WHERE o.account_id = a.account_id AND o.bell = 1 AND u.status = 'active')`,
      ),
    },
  ],
  stopped: (before, after) => {
    const reasons: string[] = [];
    const [rungBefore, rungAfter] = [valueOf(before, RUNG), valueOf(after, RUNG)];
    if (rungBefore !== rungAfter) {
      reasons.push(
        `${rungBefore} account and user pairs notified before, ${rungAfter} rung after: each bell must be lit for exactly the users notified today.`,
      );
    }
    const silent = valueOf(after, SILENT);
    if (silent > 0) {
      reasons.push(`${silent} accounts with a user are left with no bell lit.`);
    }
    return reasons;
  },
};
