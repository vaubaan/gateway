import { withImmediateTransaction } from '../../db.ts';
import { missionsReachedBy } from '../../reach.ts';
import type { Iso, MissionAccountInput, NewEvent } from '../../types.ts';
import { nowIso, type RepoContext } from '../context.ts';
import { requestRiskIdsOf, storedLinesOf } from '../request-rows.ts';
import type { MissionCore } from './core.ts';
import type { MissionEditResult, MissionsRepo } from './types.ts';

type ClosedRequest = MissionEditResult['closedRequests'][number];

export function createMissionEdit(ctx: RepoContext, core: MissionCore): Pick<MissionsRepo, 'edit'> {
  const { db } = ctx;
  const { touch, missionLogs, versions, byPerson, requireMission, writeAccounts } = core;
  const renameStmt = db.prepare<[string, string]>('UPDATE missions SET name = ? WHERE id = ?');
  const reached = missionsReachedBy('');
  // Whether the actor reaches the mission, read inside the edit's transaction.
  const reachesStmt = db.prepare<[string, string, string, string], { found: number }>(
    `SELECT 1 AS found WHERE ? IN (${reached.sql})`,
  );
  const openRequestsStmt = db.prepare<
    [string],
    { id: string; sort: string; risk_id: string; risk_ids_json: string | null }
  >(
    `SELECT id, sort, risk_id, risk_ids_json FROM requests
     WHERE mission_id = ? AND state = 'open' AND sort IN ('reset-counter', 'approve-call')`,
  );
  const closeRequestStmt = db.prepare<[string, string, string, string]>(
    `UPDATE requests SET state = 'refused', decided_at = ?, decided_by_user_id = ?,
       decision_json = ?, args_blob = NULL, key_version = NULL
     WHERE id = ? AND state = 'open'`,
  );
  const openLabelRequestsStmt = db.prepare<
    [string],
    { id: string; account_id: string | null; label_id: string | null }
  >(
    `SELECT id, account_id, label_id FROM requests
     WHERE mission_id = ? AND state = 'open' AND sort = 'add-label'`,
  );

  /** The open claims and approval requests about a label no longer picked, closed. In-transaction. */
  function closeMootRequests(
    missionId: string,
    dropped: ReadonlySet<string>,
    actorUserId: string,
    now: Iso,
    record: (event: NewEvent) => void,
  ): ClosedRequest[] {
    const closed: ClosedRequest[] = [];
    if (dropped.size === 0) return closed;
    for (const row of openRequestsStmt.all(missionId)) {
      const lines = storedLinesOf(ctx, row.id);
      const moot = [...new Set(lines.filter((l) => dropped.has(l.holdingId)).map((l) => l.riskId))];
      if (moot.length === 0) continue;
      const decision = JSON.stringify({ resolution: 'mission-changed', removed: moot });
      if (closeRequestStmt.run(now, actorUserId, decision, row.id).changes === 0) continue;
      const sort = row.sort === 'reset-counter' ? 'reset-counter' : 'approve-call';
      closed.push({ id: row.id, sort, reason: 'mission-changed' });
      record({
        kind: 'request',
        riskId: requestRiskIdsOf(row, lines)[0] ?? row.risk_id,
        holdingId: lines[0]?.holdingId ?? null,
        details: {
          request_id: row.id,
          request_sort: sort,
          state: 'refused',
          reason: 'mission-changed',
        },
      });
    }
    return closed;
  }

  /**
   * The open requests for one more label the mission holds after the edit (spec §3.2: moot),
   * closed `refused` with resolution `moot`: nobody answered them, nothing is granted.
   * In-transaction.
   */
  function closeHeldLabelRequests(
    missionId: string,
    accounts: readonly MissionAccountInput[],
    actorUserId: string,
    now: Iso,
    record: (event: NewEvent) => void,
  ): ClosedRequest[] {
    const held = new Set(
      accounts.flatMap((a) => a.labelIds.map((l) => `${a.accountId}\u0000${l}`)),
    );
    const closed: ClosedRequest[] = [];
    for (const row of openLabelRequestsStmt.all(missionId)) {
      if (row.account_id === null || row.label_id === null) continue;
      if (!held.has(`${row.account_id}\u0000${row.label_id}`)) continue;
      const decision = JSON.stringify({ resolution: 'moot' });
      if (closeRequestStmt.run(now, actorUserId, decision, row.id).changes === 0) continue;
      closed.push({ id: row.id, sort: 'add-label', reason: 'moot' });
      record({
        kind: 'request',
        riskId: null,
        details: {
          request_id: row.id,
          request_sort: 'add-label',
          state: 'refused',
          reason: 'moot',
        },
      });
    }
    return closed;
  }

  return {
    async edit(id, input) {
      const now = nowIso(ctx);
      return withImmediateTransaction(db, () => {
        const before = requireMission(id);
        const actor = input.actorUserId;
        if (
          !reachesStmt.get(id, actor, actor, actor) ||
          before.status === 'revoked' ||
          !input.unchanged(before)
        ) {
          return null;
        }
        if (before.name !== input.name) renameStmt.run(input.name, id);
        writeAccounts(id, input.accounts);
        const picked = new Set(input.accounts.flatMap((a) => a.labelIds));
        const dropped = new Set(
          before.accounts.flatMap((a) => a.labelIds).filter((labelId) => !picked.has(labelId)),
        );
        const missionLog = missionLogs.missionLogOfMission(id);
        const record = (event: NewEvent): void => {
          if (missionLog) missionLogs.recordEvent(missionLog.id, event, now);
        };
        const closed = [
          ...closeMootRequests(id, dropped, input.actorUserId, now, record),
          ...closeHeldLabelRequests(id, input.accounts, input.actorUserId, now, record),
        ];
        touch.run(now, id);
        record(input.summary(closed.length));
        versions.recordSync(
          id,
          input.restoredFrom === undefined
            ? {
                cause: 'edit',
                author:
                  input.viaMissionId !== undefined
                    ? { kind: 'mission', missionId: input.viaMissionId, userId: input.actorUserId }
                    : byPerson(input.actorUserId),
              }
            : {
                cause: 'rollback',
                author: byPerson(input.actorUserId),
                restoredFrom: input.restoredFrom,
              },
          now,
        );
        return { before, mission: requireMission(id), closedRequests: closed };
      });
    },
  };
}
