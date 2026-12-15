/**
 * The resources a rule's `never` or `approval` holds out of the label it would put them in
 * (migration 0065, risk model §4.7 "Future resources"). A hold is written once, when the
 * resource is first recorded (`write`, inside the accounts repository's transaction that
 * inserts the row), never when a page or a call reads the placement. An `asked` hold is the
 * request a validator of the account answers: a yes deletes it (the rules place the resource
 * from the next call), a no keeps it `refused`, so no discovery asks again.
 */

import { withImmediateTransaction, type StoreDb } from '../db.ts';
import { NotFoundError } from '../errors.ts';
import type { Iso } from '../types.ts';
import { nowIso, parseEnum, placeholders, type RepoContext } from './context.ts';

export const HOLD_STATES = ['never', 'asked', 'refused'] as const;
export type HoldState = (typeof HOLD_STATES)[number];

export interface ResourceHoldRecord {
  readonly resourceId: string;
  readonly accountId: string;
  /** The label the catching rule would put the resource in. */
  readonly labelId: string;
  /** The catching rule as it read when the hold was written. */
  readonly ruleSentence: string;
  readonly state: HoldState;
  readonly createdAt: Iso;
  readonly decidedAt: Iso | null;
  readonly decidedByUserId: string | null;
}

export interface HoldInput {
  readonly resourceId: string;
  readonly accountId: string;
  readonly labelId: string;
  readonly ruleSentence: string;
  readonly state: 'never' | 'asked';
}

export interface ResourceHoldsRepo {
  /** Writes the hold of a resource seen for the first time; one already there is kept. */
  write(input: HoldInput): void;
  /** The holds of an account, by resource. */
  ofAccount(accountId: string): ResourceHoldRecord[];
  /** The `asked` holds of these accounts, oldest first: the requests their validators answer. */
  askedOf(accountIds: readonly string[]): ResourceHoldRecord[];
  get(resourceId: string): ResourceHoldRecord | null;
  /**
   * A validator's answer to an `asked` hold: a yes deletes it, a no turns it `refused`. `null`
   * when the hold is no longer asked (answered by someone else, its label deleted).
   */
  answer(resourceId: string, yes: boolean, userId: string): ResourceHoldRecord | null;
  /** Deletes the holds of these resources (an owner put them in a label by hand). */
  release(resourceIds: readonly string[]): number;
}

interface HoldRow {
  resource_id: string;
  account_id: string;
  label_id: string;
  rule_sentence: string;
  state: string;
  created_at: string;
  decided_at: string | null;
  decided_by_user_id: string | null;
}

const COLUMNS = `resource_id, account_id, label_id, rule_sentence, state, created_at, decided_at,
  decided_by_user_id`;

function toRecord(row: HoldRow): ResourceHoldRecord {
  return {
    resourceId: row.resource_id,
    accountId: row.account_id,
    labelId: row.label_id,
    ruleSentence: row.rule_sentence,
    state: parseEnum(HOLD_STATES, row.state, 'resource_holds.state'),
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    decidedByUserId: row.decided_by_user_id,
  };
}

/** The holds of an account, read with its sorting (`AccountSorting.holds`). */
export function createHoldReads(db: StoreDb): {
  ofAccount(accountId: string): ResourceHoldRecord[];
} {
  const byAccount = db.prepare<[string], HoldRow>(
    `SELECT ${COLUMNS} FROM resource_holds WHERE account_id = ? ORDER BY created_at, resource_id`,
  );
  return { ofAccount: (accountId) => byAccount.all(accountId).map(toRecord) };
}

export function createResourceHoldsRepo(ctx: RepoContext): ResourceHoldsRepo {
  const { db } = ctx;
  const reads = createHoldReads(db);
  const insert = db.prepare<[string, string, string, string, string, string]>(
    `INSERT OR IGNORE INTO resource_holds
       (resource_id, account_id, label_id, rule_sentence, state, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const byResource = db.prepare<[string], HoldRow>(
    `SELECT ${COLUMNS} FROM resource_holds WHERE resource_id = ?`,
  );
  const remove = db.prepare<[string]>(
    "DELETE FROM resource_holds WHERE resource_id = ? AND state = 'asked'",
  );
  const refuse = db.prepare<[string, string, string]>(
    `UPDATE resource_holds SET state = 'refused', decided_at = ?, decided_by_user_id = ?
     WHERE resource_id = ? AND state = 'asked'`,
  );
  const releaseOne = db.prepare<[string]>('DELETE FROM resource_holds WHERE resource_id = ?');

  return {
    write(input) {
      insert.run(
        input.resourceId,
        input.accountId,
        input.labelId,
        input.ruleSentence,
        input.state,
        nowIso(ctx),
      );
    },
    ofAccount: reads.ofAccount,
    askedOf(accountIds) {
      if (accountIds.length === 0) return [];
      return db
        .prepare<string[], HoldRow>(
          `SELECT ${COLUMNS} FROM resource_holds
           WHERE state = 'asked' AND account_id IN (${placeholders(accountIds.length)})
           ORDER BY created_at, resource_id`,
        )
        .all(...accountIds)
        .map(toRecord);
    },
    get(resourceId) {
      const row = byResource.get(resourceId);
      return row ? toRecord(row) : null;
    },
    answer(resourceId, yes, userId) {
      return withImmediateTransaction(db, () => {
        const row = byResource.get(resourceId);
        if (!row) throw new NotFoundError('resource_hold', resourceId);
        if (row.state !== 'asked') return null;
        if (yes) remove.run(resourceId);
        else refuse.run(nowIso(ctx), userId, resourceId);
        const after = byResource.get(resourceId);
        return after ? toRecord(after) : toRecord(row);
      });
    },
    release(resourceIds) {
      return withImmediateTransaction(db, () =>
        resourceIds.reduce((n, id) => n + releaseOne.run(id).changes, 0),
      );
    },
  };
}
