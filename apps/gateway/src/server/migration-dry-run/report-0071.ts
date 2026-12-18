/**
 * Migration 0071 (mission reach and named tokens) in a dry run: the active tokens of the missions
 * nobody reaches are revoked (P761), every other active token keeps working under a name — a
 * member's key becomes "key of <email>" — and every holder of a yes or a request names a token
 * the way the door now does (ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name).
 */
import { valueOf, type Count, type MigrationReport, type ReportLine } from './report-lines';

/**
 * The missions nobody reaches: they hold an account, and no active user is an active user of
 * every account they hold. A mission holding no account is reached by its creator: not here.
 */
const NOBODY_REACHES = `
  SELECT m.id FROM missions m
  WHERE EXISTS (SELECT 1 FROM mission_accounts ma WHERE ma.mission_id = m.id)
    AND NOT EXISTS (
      SELECT 1 FROM users u WHERE u.status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM mission_accounts ma WHERE ma.mission_id = m.id
            AND NOT EXISTS (SELECT 1 FROM account_users au
                            WHERE au.account_id = ma.account_id AND au.user_id = u.id)))`;

/** The holders of yeses and requests still in the `member:` / `named:` form. */
const OLD_FORM = (table: string) =>
  `SELECT COUNT(*) AS n FROM ${table} WHERE holder LIKE 'member:%' OR holder LIKE 'named:%'`;

const ACTIVE = 'active tokens';
const NOBODY = 'active tokens of missions nobody reaches';
const OLD_HOLDERS = 'holders of yeses and requests in the old form';

function common(count: Count): ReportLine[] {
  return [
    {
      label: ACTIVE,
      value: count(`SELECT COUNT(*) AS n FROM mission_tokens WHERE status = 'active'`),
    },
    {
      label: NOBODY,
      value: count(
        `SELECT COUNT(*) AS n FROM mission_tokens
         WHERE status = 'active' AND mission_id IN (${NOBODY_REACHES})`,
      ),
    },
    {
      label: OLD_HOLDERS,
      value:
        count(OLD_FORM('approvals')) +
        count(OLD_FORM('permission_refusals')) +
        count(OLD_FORM('permission_requests')),
    },
  ];
}

export const REPORT_0071: MigrationReport = {
  version: 71,
  before: (count: Count): ReportLine[] => [
    ...common(count),
    {
      label: 'active member tokens',
      value: count(
        `SELECT COUNT(*) AS n FROM mission_tokens WHERE status = 'active' AND kind = 'member'`,
      ),
    },
  ],
  after: (count: Count): ReportLine[] => [
    ...common(count),
    {
      label: 'active tokens named "key of …"',
      value: count(
        `SELECT COUNT(*) AS n FROM mission_tokens WHERE status = 'active' AND name LIKE 'key of %'`,
      ),
    },
  ],
  stopped: (before, after) => {
    const reasons: string[] = [];
    const kept = valueOf(before, ACTIVE) - valueOf(before, NOBODY);
    const activeAfter = valueOf(after, ACTIVE);
    if (activeAfter !== kept) {
      reasons.push(
        `${kept} active tokens of reached missions before, ${activeAfter} active tokens after: every key of a mission somebody reaches must keep working, and only those.`,
      );
    }
    const oldAfter = valueOf(after, OLD_HOLDERS);
    if (oldAfter > 0) {
      reasons.push(
        `${oldAfter} holders of yeses and requests keep the old form: no token answers to them any more.`,
      );
    }
    return reasons;
  },
};
