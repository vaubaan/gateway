/**
 * An account's items no longer found cleaned (`accounts/unlabelled-at-start.ts` decides
 * when). For an account whose top is known (a GitHub account's one repository), its own top
 * row and every item no longer found go: a GitHub account connected before 2026-11-16 kept
 * the repositories of its old key, and a deleted branch stays listed as no longer found. A
 * mission picks labels, never items, so nothing of a mission goes with them.
 */
import { withImmediateTransaction } from '../../db.ts';
import type { RepoContext } from '../context.ts';
import type { MissionsRepo } from './types.ts';

export function createMissionGoneItems(ctx: RepoContext): Pick<MissionsRepo, 'cleanGoneItems'> {
  const { db } = ctx;
  const dropGone = db.prepare<[{ account: string; top: string }]>(
    `DELETE FROM account_resources
     WHERE account_id = @account AND (stale_since IS NOT NULL OR lower(ref) = lower(@top))`,
  );
  return {
    async cleanGoneItems(accountId, topRef) {
      return withImmediateTransaction(db, () => ({
        removed: dropGone.run({ account: accountId, top: topRef }).changes,
      }));
    },
  };
}
