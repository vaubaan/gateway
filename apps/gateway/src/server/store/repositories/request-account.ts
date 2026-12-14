import { InvariantError } from '../errors.ts';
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
