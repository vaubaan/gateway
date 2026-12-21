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
 * The requests their users read, by the accounts they touch (spec §3.6): the open
 * ones, and the ones closed since a date. "Reach this resource" is the mission's, whatever
 * account the agent named on it: read apart (`listOpenReach`, `listClosedReach`), its answerers
 * chosen by the caller (`requests/answerers.ts`). `columns` and `toRecord` are the requests
 * repository's own, so a row reads the same from here.
 */
export function accountRequestReads<Row, Rec>(
  ctx: RepoContext,
  columns: string,
  toRecord: (row: Row) => Rec,
) {
  const open = ctx.db.prepare<[string], Row>(
    `SELECT ${columns} FROM requests r
     WHERE r.state = 'open' AND r.sort <> 'reach-resource'
       AND r.account_id IN (SELECT value FROM json_each(?))
     ORDER BY r.created_at, r.id`,
  );
  const openReach = ctx.db.prepare<[], Row>(
    `SELECT ${columns} FROM requests r
     WHERE r.state = 'open' AND r.sort = 'reach-resource' ORDER BY r.created_at, r.id`,
  );
  // An open request past its expiry the sweeper has not reached yet is closed too.
  const closed = ctx.db.prepare<[string, string, string], Row>(
    `SELECT ${columns} FROM requests r
     WHERE r.sort <> 'reach-resource' AND r.account_id IN (SELECT value FROM json_each(?))
       AND ((r.state <> 'open' AND COALESCE(r.decided_at, r.expires_at) >= ?)
         OR (r.state = 'open' AND r.expires_at >= ?))
     ORDER BY COALESCE(r.decided_at, r.expires_at) DESC, r.id`,
  );
  const closedReach = ctx.db.prepare<[string, string], Row>(
    `SELECT ${columns} FROM requests r
     WHERE r.sort = 'reach-resource'
       AND ((r.state <> 'open' AND COALESCE(r.decided_at, r.expires_at) >= ?)
         OR (r.state = 'open' AND r.expires_at >= ?))
     ORDER BY COALESCE(r.decided_at, r.expires_at) DESC, r.id`,
  );
  return {
    async listOpenForAccounts(accountIds: readonly string[]): Promise<Rec[]> {
      if (accountIds.length === 0) return [];
      return open.all(JSON.stringify(accountIds)).map(toRecord);
    },
    async listClosedForAccounts(accountIds: readonly string[], since: Iso): Promise<Rec[]> {
      if (accountIds.length === 0) return [];
      return closed.all(JSON.stringify(accountIds), since, since).map(toRecord);
    },
    /** Every open "reach this resource": the caller keeps those the reader answers. */
    async listOpenReach(): Promise<Rec[]> {
      return openReach.all().map(toRecord);
    },
    /** Every "reach this resource" closed since `since`: the caller keeps the reader's. */
    async listClosedReach(since: Iso): Promise<Rec[]> {
      return closedReach.all(since, since).map(toRecord);
    },
  };
}
