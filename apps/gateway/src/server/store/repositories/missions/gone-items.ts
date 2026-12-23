/**
 * An account's items no longer found cleaned (`accounts/unlabelled-at-start.ts` decides
 * when). For an account whose top is known (a GitHub account's one repository), its own top
 * row and every item no longer found go: a GitHub account connected before 2026-11-16 kept
 * the repositories of its old key, and a deleted branch stays listed as no longer found. A
 * mission picks labels, never items, so nothing of a mission goes with them. The account's
 * root row (SDK 6: the live row of the plugin's root type, a GitHub account's repository whose
 * ref is its top) never goes: every call reads the root from it (`rootResourceOf`).
 */
import { withImmediateTransaction } from '../../db.ts';
import type { RepoContext } from '../context.ts';
import type { MissionsRepo } from './types.ts';

export function createMissionGoneItems(ctx: RepoContext): Pick<MissionsRepo, 'cleanGoneItems'> {
  const { db } = ctx;
  const dropGone = db.prepare<[{ account: string; top: string; root: string | null }]>(
    `DELETE FROM account_resources
     WHERE account_id = @account AND (stale_since IS NOT NULL OR lower(ref) = lower(@top))
       AND NOT (stale_since IS NULL AND level IS NOT NULL AND level = @root)`,
  );
  return {
    async cleanGoneItems(accountId, topRef, rootType) {
      return withImmediateTransaction(db, () => ({
        removed: dropGone.run({ account: accountId, top: topRef, root: rootType }).changes,
      }));
    },
  };
}
