/**
 * Migration 0070 (account users) in a dry run: the people who held each account before — its
 * owner, its owner group's members, whoever an active share reached, directly or through a
 * group — must be exactly its users after, and no account an active person held may be left
 * without user by the move (ADR an-account-has-users-all-equals-and-without-user-is-derived).
 */
import { valueOf, type Count, type MigrationReport, type ReportLine } from './report-lines';

const NOT_HOST = `COALESCE(json_extract(ac.metadata_json, '$.credential_kind'), '') <> 'host'`; // sqlite: json_extract

/** The (account, person) pairs the old tables give, as 0070 reads them. */
const HELD_BEFORE = `
  SELECT id AS account_id, owner_user_id AS user_id FROM accounts WHERE owner_kind = 'user'
  UNION SELECT a.id, gm.user_id FROM accounts a
    JOIN group_members gm ON gm.group_id = a.owner_group_id WHERE a.owner_kind = 'group'
  UNION SELECT account_id, target_user_id FROM shares
    WHERE status = 'active' AND target_kind = 'user'
  UNION SELECT s.account_id, gm.user_id FROM shares s
    JOIN group_members gm ON gm.group_id = s.target_group_id
    WHERE s.status = 'active' AND s.target_kind = 'group'`;

/** Accounts not revoked, not a Vaubaan account, that an active person holds through `pairs`. */
const heldByActive = (pairs: string) => `
  SELECT COUNT(DISTINCT ac.id) AS n FROM (${pairs}) p
  JOIN users u ON u.id = p.user_id AND u.status = 'active'
  JOIN accounts ac ON ac.id = p.account_id
  WHERE ac.status <> 'revoked' AND ${NOT_HOST}`;

const PAIRS = 'account and person pairs';
const HELD = 'accounts an active person holds';

export const REPORT_0070: MigrationReport = {
  version: 70,
  before: (count: Count): ReportLine[] => [
    { label: PAIRS, value: count(`SELECT COUNT(*) AS n FROM (${HELD_BEFORE})`) },
    { label: HELD, value: count(heldByActive(HELD_BEFORE)) },
    {
      label: 'accounts unowned',
      value: count(`SELECT COUNT(*) AS n FROM accounts WHERE status = 'unowned'`),
    },
    {
      label: 'active shares',
      value: count(`SELECT COUNT(*) AS n FROM shares WHERE status = 'active'`),
    },
    {
      label: 'validators named by group',
      value: count(`SELECT COUNT(*) AS n FROM account_validators WHERE principal_kind = 'group'`),
    },
  ],
  after: (count: Count): ReportLine[] => [
    { label: PAIRS, value: count('SELECT COUNT(*) AS n FROM account_users') },
    { label: HELD, value: count(heldByActive('SELECT account_id, user_id FROM account_users')) },
    {
      label: 'accounts without user',
      value: count(
        `SELECT COUNT(*) AS n FROM accounts ac WHERE ac.status <> 'revoked' AND ${NOT_HOST}
         AND NOT EXISTS (SELECT 1 FROM account_users au JOIN users u ON u.id = au.user_id
           WHERE au.account_id = ac.id AND u.status = 'active')`,
      ),
    },
  ],
  stopped: (before, after) => {
    const reasons: string[] = [];
    const [pairsBefore, pairsAfter] = [valueOf(before, PAIRS), valueOf(after, PAIRS)];
    if (pairsBefore !== pairsAfter) {
      reasons.push(
        `${pairsBefore} account and person pairs before, ${pairsAfter} after: each account must have exactly the people who held it as users.`,
      );
    }
    const [heldBefore, heldAfter] = [valueOf(before, HELD), valueOf(after, HELD)];
    if (heldAfter < heldBefore) {
      reasons.push(
        `${heldBefore - heldAfter} accounts an active person held are left without user by the move.`,
      );
    }
    return reasons;
  },
};
