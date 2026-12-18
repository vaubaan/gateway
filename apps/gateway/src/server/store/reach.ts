/**
 * Who reaches a mission — the one statement of the rule (spec §2.2; ADR
 * a-mission-is-reached-through-its-accounts-and-a-token-is-a-name).
 *
 * A user reaches a mission when they are active and an active user of every account the
 * mission holds (`account_users`): they see it, edit it, make, replace and revoke its tokens,
 * and revoke it. Derived at every check, never stored. A mission that holds no account any more
 * is reached by its creator only, so that someone can still add a label to it or revoke it. The
 * creator is otherwise information, never a right.
 *
 * Pure, and in the store on purpose, like `mission-reach.ts`: the services ask it per mission
 * (`reaches`), the repositories list and scope by it in SQL (`missionsReachedBy`), and both say
 * the same thing.
 */
import type { MissionRecord, UserRecord } from './types.ts';

/**
 * Whether `user` reaches `mission`. `accountIds`: the accounts the user is a user of (their
 * `account_users` rows); `user`: their row, `null` when the instance does not know them.
 */
export function reaches(
  mission: Pick<MissionRecord, 'creatorUserId' | 'accounts'>,
  user: Pick<UserRecord, 'id' | 'status'> | null,
  accountIds: ReadonlySet<string>,
): boolean {
  if (user?.status !== 'active') return false;
  if (mission.accounts.length === 0) return mission.creatorUserId === user.id;
  return mission.accounts.every((account) => accountIds.has(account.accountId));
}

/** The accounts of `mission` the user is not a user of: what they miss to reach it. */
export function accountsMissed(
  mission: Pick<MissionRecord, 'accounts'>,
  accountIds: ReadonlySet<string>,
): string[] {
  return mission.accounts.map((a) => a.accountId).filter((id) => !accountIds.has(id));
}

/**
 * The same rule in SQL: the ids of the missions `userId` reaches, as a subquery and its
 * parameters (`IN (<sql>)`).
 */
export function missionsReachedBy(userId: string): {
  readonly sql: string;
  readonly params: readonly string[];
} {
  return {
    sql: `SELECT m.id FROM missions m
      WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = ? AND u.status = 'active')
        AND NOT EXISTS (
          SELECT 1 FROM mission_accounts ma WHERE ma.mission_id = m.id
            AND NOT EXISTS (SELECT 1 FROM account_users au
                            WHERE au.account_id = ma.account_id AND au.user_id = ?))
        AND (EXISTS (SELECT 1 FROM mission_accounts ma WHERE ma.mission_id = m.id)
             OR m.creator_user_id = ?)`,
    params: [userId, userId, userId],
  };
}
