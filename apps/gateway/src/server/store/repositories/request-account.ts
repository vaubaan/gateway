import { InvariantError } from '../errors.ts';
import type { Iso } from '../types.ts';
import type { RepoContext } from './context.ts';

/**
 * The one account the labels of a request's lines belong to; `null` when they name no label
 * (lines of the old model). Lines on two accounts are a caller's error: a call runs on one.
 */
export function accountOfLines(ctx: RepoContext, requestId: string): string | null {
  const accounts = ctx.db
    .prepare<[string], { account_id: string }>(
      `SELECT DISTINCT l.account_id FROM request_lines rl JOIN labels l ON l.id = rl.holding_id
       WHERE rl.request_id = ?`,
    )
    .all(requestId);
  if (accounts.length > 1) {
    throw new InvariantError(`request ${requestId} names the labels of several accounts`);
  }
  return accounts[0]?.account_id ?? null;
}

/**
 * The requests their validators read, by the accounts they touch (spec §3.6): the open
 * ones, and the ones closed since a date. `columns` and `toRecord` are the requests
 * repository's own, so a row reads the same from here.
 */
export function accountRequestReads<Row, Rec>(
  ctx: RepoContext,
  columns: string,
  toRecord: (row: Row) => Rec,
) {
  const open = ctx.db.prepare<[string], Row>(
    `SELECT ${columns} FROM requests r
     WHERE r.state = 'open' AND r.account_id IN (SELECT value FROM json_each(?))
     ORDER BY r.created_at, r.id`,
  );
  // An open request past its expiry the sweeper has not reached yet is closed too.
  const closed = ctx.db.prepare<[string, string, string], Row>(
    `SELECT ${columns} FROM requests r
     WHERE r.account_id IN (SELECT value FROM json_each(?))
       AND ((r.state <> 'open' AND COALESCE(r.decided_at, r.expires_at) >= ?)
         OR (r.state = 'open' AND r.expires_at >= ?))
     ORDER BY COALESCE(r.decided_at, r.expires_at) DESC, r.id`,
  );
  // Requests for one more account touch no account: who reads one is decided above the
  // store, from the accounts of its service the mission's creator can use now (spec §3.6).
  const openAsks = ctx.db.prepare<[], Row>(
    `SELECT ${columns} FROM requests r WHERE r.state = 'open' AND r.service IS NOT NULL
     ORDER BY r.created_at, r.id`,
  );
  const closedAsks = ctx.db.prepare<[string, string], Row>(
    `SELECT ${columns} FROM requests r
     WHERE r.service IS NOT NULL
       AND ((r.state <> 'open' AND COALESCE(r.decided_at, r.expires_at) >= ?)
         OR (r.state = 'open' AND r.expires_at >= ?))
     ORDER BY COALESCE(r.decided_at, r.expires_at) DESC, r.id`,
  );
  return {
    async listOpenAccountAsks(): Promise<Rec[]> {
      return openAsks.all().map(toRecord);
    },
    async listClosedAccountAsks(since: Iso): Promise<Rec[]> {
      return closedAsks.all(since, since).map(toRecord);
    },
    async listOpenForAccounts(accountIds: readonly string[]): Promise<Rec[]> {
      if (accountIds.length === 0) return [];
      return open.all(JSON.stringify(accountIds)).map(toRecord);
    },
    async listClosedForAccounts(accountIds: readonly string[], since: Iso): Promise<Rec[]> {
      if (accountIds.length === 0) return [];
      return closed.all(JSON.stringify(accountIds), since, since).map(toRecord);
    },
  };
}
