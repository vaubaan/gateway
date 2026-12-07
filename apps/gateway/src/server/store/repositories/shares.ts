import { withImmediateTransaction } from '../db.ts';
import { InvariantError, NotFoundError } from '../errors.ts';
import type { Principal, ShareRecord } from '../types.ts';
import {
  nowIso,
  parseEnum,
  principalColumns,
  principalFromColumns,
  principalPredicate,
  type RepoContext,
} from './context.ts';
import { SHARE_STATUSES } from './enums.ts';

export interface CreateShareInput {
  readonly accountId: string;
  readonly target: Principal;
  readonly createdByUserId: string;
}

/**
 * One share, named by its account and its id together: no repository method reads
 * or changes a share by its id alone, so a caller that forgot the account reaches
 * nothing (security audit 2026-10-31, L8). A share of another account reads as
 * missing.
 */
export interface ShareKey {
  readonly accountId: string;
  readonly shareId: string;
}

export interface SharesRepo {
  create(input: CreateShareInput): Promise<ShareRecord>;
  /** The share, if it is one of that account's; `null` otherwise. */
  get(key: ShareKey): Promise<ShareRecord | null>;
  listForAccount(accountId: string): Promise<ShareRecord[]>;
  /**
   * Active shares whose target is any of the principals (a user and their groups),
   * on one account when `accountId` is given.
   */
  listActiveForTargets(
    principals: readonly Principal[],
    accountId?: string,
  ): Promise<ShareRecord[]>;
  /**
   * The share of an account to a target, made once: when the target already holds an
   * active share of that account, it is returned and nothing is written (`created`
   * false). Checked and written in one transaction, so a target never holds two
   * active shares of one account.
   */
  createUnlessHeld(input: CreateShareInput): Promise<{ share: ShareRecord; created: boolean }>;
  /**
   * Revokes an active share of that account. `NotFoundError` for an unknown share or
   * another account's; `InvariantError` when it is already revoked.
   */
  revoke(key: ShareKey): Promise<ShareRecord>;
}

interface ShareRow {
  id: string;
  account_id: string;
  target_kind: string;
  target_user_id: string | null;
  target_group_id: string | null;
  status: string;
  created_by_user_id: string;
  created_at: string;
  revoked_at: string | null;
}

const COLUMNS = `id, account_id, target_kind, target_user_id, target_group_id, status,
  created_by_user_id, created_at, revoked_at`;
/** Distinct compiled shapes of `listActiveForTargets` kept at once. */
const MAX_ACTIVE_STATEMENTS = 64;

export function createSharesRepo(ctx: RepoContext): SharesRepo {
  const { db } = ctx;
  const byId = db.prepare<[string], ShareRow>(`SELECT ${COLUMNS} FROM shares WHERE id = ?`);
  const byKey = db.prepare<[string, string], ShareRow>(
    `SELECT ${COLUMNS} FROM shares WHERE account_id = ? AND id = ?`,
  );
  const byAccount = db.prepare<[string], ShareRow>(
    `SELECT ${COLUMNS} FROM shares WHERE account_id = ? ORDER BY created_at`,
  );
  const insert = db.prepare<[string, string, string, string | null, string | null, string, string]>(
    `INSERT INTO shares (id, account_id, target_kind, target_user_id, target_group_id, status,
       created_by_user_id, created_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
  );
  const revokeActiveOfAccount = db.prepare<[string, string, string]>(
    `UPDATE shares SET status = 'revoked', revoked_at = ?
     WHERE account_id = ? AND id = ? AND status = 'active'`,
  );

  // The execution door asks `listActiveForTargets` on every call of a mission grounded
  // in a share. Its SQL text only varies with the number of principals, so the compiled
  // statement is kept per text: a handful of shapes, bounded, tied to this handle.
  const activeStatements = new Map<string, ReturnType<typeof prepareActive>>();
  function prepareActive(sql: string) {
    return db.prepare<string[], ShareRow>(sql);
  }
  function activeForTargets(sql: string) {
    let statement = activeStatements.get(sql);
    if (!statement) {
      if (activeStatements.size >= MAX_ACTIVE_STATEMENTS) activeStatements.clear();
      statement = prepareActive(sql);
      activeStatements.set(sql, statement);
    }
    return statement;
  }

  function toRecord(row: ShareRow): ShareRecord {
    return {
      id: row.id,
      accountId: row.account_id,
      target: principalFromColumns(row.target_kind, row.target_user_id, row.target_group_id),
      status: parseEnum(SHARE_STATUSES, row.status, 'shares.status'),
      createdByUserId: row.created_by_user_id,
      createdAt: row.created_at,
      revokedAt: row.revoked_at,
    };
  }

  function requireShare(id: string): ShareRecord {
    const row = byId.get(id);
    if (!row) throw new NotFoundError('share', id);
    return toRecord(row);
  }

  function insertShare(id: string, input: CreateShareInput, now: string) {
    const target = principalColumns(input.target);
    insert.run(
      id,
      input.accountId,
      target.kind,
      target.userId,
      target.groupId,
      input.createdByUserId,
      now,
    );
  }

  return {
    async create(input) {
      const id = ctx.newId();
      insertShare(id, input, nowIso(ctx));
      return requireShare(id);
    },
    async createUnlessHeld(input) {
      const pred = principalPredicate([input.target], 'target_user_id', 'target_group_id');
      const outcome = withImmediateTransaction(db, () => {
        const active = db
          .prepare<string[], ShareRow>(
            `SELECT ${COLUMNS} FROM shares
             WHERE status = 'active' AND account_id = ? AND ${pred.sql} ORDER BY created_at`,
          )
          .get(input.accountId, ...pred.params);
        if (active) return { held: active, id: active.id };
        const id = ctx.newId();
        insertShare(id, input, nowIso(ctx));
        return { held: null, id };
      });
      if (outcome.held) return { share: toRecord(outcome.held), created: false };
      return { share: requireShare(outcome.id), created: true };
    },
    async get({ accountId, shareId }) {
      const row = byKey.get(accountId, shareId);
      return row ? toRecord(row) : null;
    },
    async listForAccount(accountId) {
      return byAccount.all(accountId).map(toRecord);
    },
    async listActiveForTargets(principals, accountId) {
      const pred = principalPredicate(principals, 'target_user_id', 'target_group_id');
      const onAccount = accountId === undefined ? '' : ' AND account_id = ?';
      return activeForTargets(
        `SELECT ${COLUMNS} FROM shares
         WHERE status = 'active' AND ${pred.sql}${onAccount} ORDER BY created_at`,
      )
        .all(...pred.params, ...(accountId === undefined ? [] : [accountId]))
        .map(toRecord);
    },
    async revoke({ accountId, shareId }) {
      // The conditional UPDATE is the check; the re-read only picks the error.
      const changed = revokeActiveOfAccount.run(nowIso(ctx), accountId, shareId).changes;
      const row = byKey.get(accountId, shareId);
      if (!row) throw new NotFoundError('share', shareId);
      if (changed === 0) throw new InvariantError(`share ${shareId} is already revoked`);
      return toRecord(row);
    },
  };
}
