/**
 * The validators an account's owners named (migration 0057, spec §3.6 "Validators"): the
 * people who answer the requests touching the account. No row: every owner answers. The
 * rule that a validator is always a current owner, and the fallback to every owner when
 * none of the named is one any more, are `authority/validators.ts`'s: this table keeps the
 * names as written. Lot 5 writes people only; the table's group rows are left for later.
 */

import { withImmediateTransaction } from '../db.ts';
import type { RepoContext } from './context.ts';

export interface AccountValidatorsRepo {
  /** The users named as the account's validators, sorted; empty when none is named. */
  namedOf(accountId: string): Promise<string[]>;
  /** Names these users, in place of any named before; `null` or empty: every owner again. */
  replace(accountId: string, userIds: readonly string[] | null): Promise<void>;
}

export function createAccountValidatorsRepo(ctx: RepoContext): AccountValidatorsRepo {
  const { db } = ctx;
  const named = db.prepare<[string], { user_id: string }>(
    `SELECT user_id FROM account_validators
     WHERE account_id = ? AND principal_kind = 'user' ORDER BY user_id`,
  );
  const clear = db.prepare<[string]>('DELETE FROM account_validators WHERE account_id = ?');
  const insert = db.prepare<[string, string]>(
    `INSERT INTO account_validators (account_id, principal_kind, user_id) VALUES (?, 'user', ?)`,
  );

  return {
    async namedOf(accountId) {
      return named.all(accountId).map((row) => row.user_id);
    },
    async replace(accountId, userIds) {
      withImmediateTransaction(db, () => {
        clear.run(accountId);
        for (const userId of new Set(userIds ?? [])) insert.run(accountId, userId);
      });
    },
  };
}
