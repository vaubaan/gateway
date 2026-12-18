/**
 * The users of each account (migration 0070; ADR the-ideal-model-is-the-reference-target, A1
 * and A2; spec §2.2, §2.3): people only, all equals. A deactivated user keeps their row and
 * counts as no user until reactivated; an account none of whose users is active is "without
 * user", derived here, never stored.
 *
 * "Never alone" (invariant 5) binds users, never administration (D10): `remove` refuses to take
 * the last active user away, in the same transaction as the write; a deactivation is never
 * refused, and an account it leaves without user waits for an administrator to `add` one.
 *
 * The bell (migration 0072; ADR a-bell-per-account-and-user-rings-any-user-answers): each user's
 * switch for the account's requests. An account keeps one lit among its active users: turning
 * off the last one is refused, and when a departure (a removal, a leave, a deactivation) leaves
 * none lit, every remaining user's bell is lit in the same write (`relight`).
 */
import { withImmediateTransaction } from '../db.ts';
import type { AccountRecord } from '../types.ts';
import { nowIso, type RepoContext } from './context.ts';

export interface AccountUserRecord {
  readonly accountId: string;
  readonly userId: string;
  readonly addedAt: string;
  /** Whether the user is active now: a deactivated one is no user until reactivated. */
  readonly active: boolean;
  /** Whether the account's requests ring them. */
  readonly bell: boolean;
}

/** What `setBell` did; `last-bell`: it is the last one lit among the active users. */
export type SetBellOutcome = 'set' | 'not-a-user' | 'last-bell';

/** What `add` did; `host`: a Vaubaan account takes no other user than its person. */
export type AddUserOutcome = 'added' | 'already' | 'host';

/** What `remove` did; `last-user`: they are its last active user, nothing was written. */
export type RemoveUserOutcome = 'removed' | 'not-a-user' | 'last-user';

export interface AccountUsersRepo {
  /** Every user of the account, active or not, in the order they were added. */
  usersOf(accountId: string): Promise<AccountUserRecord[]>;
  /** Whether `userId` is an active user of the account now. */
  isUser(accountId: string, userId: string): Promise<boolean>;
  /** The ids of the accounts `userId` is a user of (their own status is not judged here). */
  accountIdsOf(userId: string): Promise<string[]>;
  add(accountId: string, userId: string): Promise<AddUserOutcome>;
  /** Refused when no other active user would remain (spec §2.3). */
  remove(accountId: string, userId: string): Promise<RemoveUserOutcome>;
  /**
   * The accounts not revoked that no active user is left on, oldest first, but a Vaubaan
   * account (host), which waits for its person and is given to nobody else.
   */
  withoutUser(): Promise<AccountRecord['id'][]>;
  /** Turns a user's bell on the account on or off; never the last one lit off. */
  setBell(accountId: string, userId: string, on: boolean): Promise<SetBellOutcome>;
  /**
   * After `userId` stopped counting (deactivated): on each of their accounts left with no bell
   * lit among its active users, lights every active user's. Returns those accounts' ids.
   */
  relightAfter(userId: string): Promise<string[]>;
}

interface UserRow {
  account_id: string;
  user_id: string;
  added_at: string;
  active: number;
  bell: number;
}

const ACTIVE = `EXISTS (SELECT 1 FROM users u WHERE u.id = au.user_id AND u.status = 'active')`;

export function createAccountUsersRepo(ctx: RepoContext): AccountUsersRepo {
  const { db } = ctx;
  const usersOf = db.prepare<[string], UserRow>(
    `SELECT au.account_id, au.user_id, au.added_at, ${ACTIVE} AS active, au.bell
     FROM account_users au WHERE au.account_id = ? ORDER BY au.added_at, au.user_id`,
  );
  const isUser = db.prepare<[string, string], { found: number }>(
    `SELECT 1 AS found FROM account_users au
     WHERE au.account_id = ? AND au.user_id = ? AND ${ACTIVE}`,
  );
  const accountIdsOf = db.prepare<[string], { account_id: string }>(
    `SELECT au.account_id FROM account_users au JOIN accounts a ON a.id = au.account_id
     WHERE au.user_id = ? ORDER BY a.created_at, a.id`,
  );
  const insert = db.prepare<[string, string, string]>(
    'INSERT OR IGNORE INTO account_users (account_id, user_id, added_at) VALUES (?, ?, ?)',
  );
  const isHost = db.prepare<[string], { found: number }>(
    `SELECT 1 AS found FROM accounts
     WHERE id = ? AND json_extract(metadata_json, '$.credential_kind') = 'host'`, // sqlite: json_extract
  );
  const othersActive = db.prepare<[string, string], { n: number }>(
    `SELECT COUNT(*) AS n FROM account_users au
     WHERE au.account_id = ? AND au.user_id <> ? AND ${ACTIVE}`,
  );
  const remove = db.prepare<[string, string]>(
    'DELETE FROM account_users WHERE account_id = ? AND user_id = ?',
  );
  const isRow = db.prepare<[string, string], { found: number }>(
    'SELECT 1 AS found FROM account_users WHERE account_id = ? AND user_id = ?',
  );
  // A Vaubaan account (host) is its person's own: none is ever given to someone else.
  const withoutUser = db.prepare<[], { id: string }>(
    `SELECT a.id FROM accounts a
     WHERE a.status <> 'revoked'
       AND COALESCE(json_extract(a.metadata_json, '$.credential_kind'), '') <> 'host'
       AND NOT EXISTS (SELECT 1 FROM account_users au WHERE au.account_id = a.id AND ${ACTIVE})
     ORDER BY a.created_at, a.id`, // sqlite: json_extract
  );

  const othersLit = db.prepare<[string, string], { n: number }>(
    `SELECT COUNT(*) AS n FROM account_users au
     WHERE au.account_id = ? AND au.user_id <> ? AND au.bell = 1 AND ${ACTIVE}`,
  );
  const setBell = db.prepare<[number, string, string]>(
    'UPDATE account_users SET bell = ? WHERE account_id = ? AND user_id = ?',
  );
  // Lights every active user's bell on the account when none of them has one lit.
  const relight = db.prepare<[string, string]>(
    `UPDATE account_users AS au SET bell = 1
     WHERE au.account_id = ? AND ${ACTIVE}
       AND NOT EXISTS (SELECT 1 FROM account_users o JOIN users u ON u.id = o.user_id
         WHERE o.account_id = ? AND o.bell = 1 AND u.status = 'active')`,
  );
  const accountsOfUser = db.prepare<[string], { account_id: string }>(
    'SELECT account_id FROM account_users WHERE user_id = ?',
  );

  return {
    async usersOf(accountId) {
      return usersOf.all(accountId).map((row) => ({
        accountId: row.account_id,
        userId: row.user_id,
        addedAt: row.added_at,
        active: row.active === 1,
        bell: row.bell === 1,
      }));
    },
    async isUser(accountId, userId) {
      return isUser.get(accountId, userId) !== undefined;
    },
    async accountIdsOf(userId) {
      return accountIdsOf.all(userId).map((row) => row.account_id);
    },
    async add(accountId, userId) {
      const now = nowIso(ctx);
      return withImmediateTransaction(db, (): AddUserOutcome => {
        if (isRow.get(accountId, userId)) return 'already';
        if (isHost.get(accountId)) return 'host';
        insert.run(accountId, userId, now);
        return 'added';
      });
    },
    async remove(accountId, userId) {
      return withImmediateTransaction(db, (): RemoveUserOutcome => {
        if (!isRow.get(accountId, userId)) return 'not-a-user';
        if ((othersActive.get(accountId, userId)?.n ?? 0) === 0) return 'last-user';
        remove.run(accountId, userId);
        relight.run(accountId, accountId);
        return 'removed';
      });
    },
    async setBell(accountId, userId, on) {
      return withImmediateTransaction(db, (): SetBellOutcome => {
        if (!isRow.get(accountId, userId)) return 'not-a-user';
        if (!on && (othersLit.get(accountId, userId)?.n ?? 0) === 0) return 'last-bell';
        setBell.run(on ? 1 : 0, accountId, userId);
        return 'set';
      });
    },
    async relightAfter(userId) {
      return withImmediateTransaction(db, () =>
        accountsOfUser
          .all(userId)
          .map((row) => row.account_id)
          .filter((accountId) => relight.run(accountId, accountId).changes > 0),
      );
    },
    async withoutUser() {
      return withoutUser.all().map((row) => row.id);
    },
  };
}
