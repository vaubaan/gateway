/**
 * An account's items no longer found cleaned, and the holdings they leave empty moved to
 * its unlabelled items when that gives them nothing they did not name (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-10;
 * `accounts/unlabelled-at-start.ts` decides when). For an account whose top is known (a
 * GitHub account's one repository), its own top row and every item no longer found go (a
 * GitHub account connected before 2026-11-16 kept the repositories of its old key; a
 * deleted branch stays listed as no longer found), with two rules for a holding with no
 * label that names only rows that go:
 *
 * - one of them is the top or under it (`acme/app`, `acme/app:main`): it holds the
 *   account's unlabelled items, which are the top's, and names nothing (a row of another
 *   repository it also named included: what it gains, it had named);
 * - none is (all in another repository of the old key): never widened to a repository it
 *   did not name. It is left as it is, its rows kept, so its card reads "holds only …
 *   no longer found" and its owner decides.
 */
import { withImmediateTransaction } from '../../db.ts';
import type { RepoContext } from '../context.ts';
import type { MissionsRepo } from './types.ts';

/** The account's rows that go: its own top (case aside) and every item no longer found. */
const GONE = `SELECT id FROM account_resources
  WHERE account_id = @account AND (stale_since IS NOT NULL OR lower(ref) = lower(@top))`;

/** A row of the top or under it (`<top>:<branch>`), case aside; no LIKE: `_` is literal. */
const ON_TOP = `(lower(r.ref) = lower(@top)
  OR lower(substr(r.ref, 1, length(@top) + 1)) = lower(@top) || ':')`;

/** A holding with no label, not on the unlabelled items, whose every named row goes. */
const ONLY_GONE = `h.account_id = @account AND h.label_id IS NULL AND h.unlabelled = 0
  AND EXISTS (
    SELECT 1 FROM mission_resources m
    WHERE m.holding_id = h.id AND m.resource_id IN (${GONE})
  )
  AND NOT EXISTS (
    SELECT 1 FROM mission_resources m
    WHERE m.holding_id = h.id AND m.resource_id NOT IN (${GONE})
  )`;

/** The named parameters of the statements: the account and its top. */
interface Where {
  readonly account: string;
  readonly top: string;
}

export function createMissionGoneItems(ctx: RepoContext): Pick<MissionsRepo, 'cleanGoneItems'> {
  const { db } = ctx;
  // Left only with rows that go, one of them the top's: the unlabelled items are what it named.
  const toUnlabelled = db.prepare<[Where], { id: string }>(
    `SELECT h.id FROM mission_holdings h
     WHERE ${ONLY_GONE}
       AND EXISTS (
         SELECT 1 FROM mission_resources m JOIN account_resources r ON r.id = m.resource_id
         WHERE m.holding_id = h.id AND ${ON_TOP}
       )`,
  );
  const holdUnlabelled = db.prepare<[string]>(
    `UPDATE mission_holdings SET unlabelled = 1 WHERE id = ?`,
  );
  // Its names go with it, a row kept for another holding included: it holds the unlabelled items.
  const dropNamed = db.prepare<[{ holding: string } & Where]>(
    `DELETE FROM mission_resources WHERE holding_id = @holding AND resource_id IN (${GONE})`,
  );
  // The rows that go, but those a holding left only with them still names (another
  // repository's): kept, for its card to say so. Their mission rows and label items go
  // with the others (ON DELETE CASCADE), as in 0050.
  const dropGone = db.prepare<[Where]>(
    `DELETE FROM account_resources
     WHERE id IN (${GONE})
       AND id NOT IN (
         SELECT m.resource_id FROM mission_resources m JOIN mission_holdings h ON h.id = m.holding_id
         WHERE ${ONLY_GONE}
       )`,
  );

  return {
    async cleanGoneItems(accountId, topRef) {
      return withImmediateTransaction(db, () => {
        const where = { account: accountId, top: topRef };
        const holdings = toUnlabelled.all(where);
        for (const holding of holdings) {
          holdUnlabelled.run(holding.id);
          dropNamed.run({ holding: holding.id, ...where });
        }
        const removed = dropGone.run(where).changes;
        return { holdings: holdings.length, removed };
      });
    },
  };
}
