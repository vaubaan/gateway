/**
 * An account's items no longer found cleaned, and the holdings they leave empty moved to
 * its unlabelled items (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths,
 * amendment 2026-12-10; `accounts/unlabelled-at-start.ts` decides when). Migration 0050's
 * rule widened, owner decision: for an account whose top is known, its own top row and
 * every item no longer found go (a GitHub account connected before 2026-11-16 kept the
 * repositories of its old key; a deleted branch stays listed as no longer found).
 */
import { withImmediateTransaction } from '../../db.ts';
import type { RepoContext } from '../context.ts';
import type { MissionsRepo } from './types.ts';

/** The account's rows that go: its own top (case aside) and every item no longer found. */
const GONE = `SELECT id FROM account_resources
  WHERE account_id = @account AND (stale_since IS NOT NULL OR lower(ref) = lower(@top))`;

/** The named parameters of the statements: the account and its top. */
interface Where {
  readonly account: string;
  readonly top: string;
}

export function createMissionGoneItems(ctx: RepoContext): Pick<MissionsRepo, 'cleanGoneItems'> {
  const { db } = ctx;
  // A holding with no label, not already on the unlabelled items, that names a row that
  // goes and none that stays.
  const leftEmpty = db.prepare<[Where], { id: string }>(
    `SELECT h.id FROM mission_holdings h
     WHERE h.account_id = @account AND h.label_id IS NULL AND h.unlabelled = 0
       AND EXISTS (
         SELECT 1 FROM mission_resources m
         WHERE m.holding_id = h.id AND m.resource_id IN (${GONE})
       )
       AND NOT EXISTS (
         SELECT 1 FROM mission_resources m
         WHERE m.holding_id = h.id AND m.resource_id NOT IN (${GONE})
       )`,
  );
  const holdUnlabelled = db.prepare<[string]>(
    `UPDATE mission_holdings SET unlabelled = 1 WHERE id = ?`,
  );
  // Their mission rows and label items go with them (ON DELETE CASCADE), as in 0050.
  const dropGone = db.prepare<[Where]>(`DELETE FROM account_resources WHERE id IN (${GONE})`);

  return {
    async cleanGoneItems(accountId, topRef) {
      return withImmediateTransaction(db, () => {
        const where = { account: accountId, top: topRef };
        const holdings = leftEmpty.all(where);
        for (const holding of holdings) holdUnlabelled.run(holding.id);
        const removed = dropGone.run(where).changes;
        return { holdings: holdings.length, removed };
      });
    },
  };
}
