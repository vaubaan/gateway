import { withImmediateTransaction } from '../../db.ts';
import { missionsReachedBy } from '../../reach.ts';
import type { Iso, NewEvent } from '../../types.ts';
import { nowIso, type RepoContext } from '../context.ts';
import { requestRiskIdsOf, storedLinesOf } from '../requests.ts';
import type { MissionCore } from './core.ts';
import type { MissionsRepo } from './types.ts';

export function createMissionEdit(ctx: RepoContext, core: MissionCore): Pick<MissionsRepo, 'edit'> {
  const { db } = ctx;
  const { setExpiry, touch, missionLogs, versions, byPerson, requireMission, writeAccounts } = core;
  const renameStmt = db.prepare<[string, string]>('UPDATE missions SET name = ? WHERE id = ?');
  const reached = missionsReachedBy('');
  // Whether the actor reaches the mission, read inside the edit's transaction.
  const reachesStmt = db.prepare<[string, string, string, string], { found: number }>(
    `SELECT 1 AS found WHERE ? IN (${reached.sql})`,
  );
  // Every expression of an UPDATE reads the row as it was: `closed_at` sees the old status.
  const reviveStmt = db.prepare<[string | null, string]>(
    `UPDATE missions SET expires_at = ?,
       status = CASE WHEN status = 'expired' THEN 'active' ELSE status END,
       closed_at = CASE WHEN status = 'expired' THEN NULL ELSE closed_at END
     WHERE id = ?`,
  );
  const openRequestsStmt = db.prepare<
    [string],
    { id: string; kind: string; risk_id: string; risk_ids_json: string | null }
  >(
    `SELECT id, kind, risk_id, risk_ids_json FROM requests
     WHERE mission_id = ? AND state = 'open' AND kind IN ('claim', 'approval')`,
  );
  const closeRequestStmt = db.prepare<[string, string, string, string]>(
    `UPDATE requests SET state = 'refused', decided_at = ?, decided_by_user_id = ?,
       decision_json = ?, args_blob = NULL, key_version = NULL
     WHERE id = ? AND state = 'open'`,
  );

  /** The open claims and approval requests about a label no longer picked, closed. In-transaction. */
  function closeMootRequests(
    missionId: string,
    dropped: ReadonlySet<string>,
    actorUserId: string,
    now: Iso,
    record: (event: NewEvent) => void,
  ): { id: string; kind: 'claim' | 'approval' }[] {
    const closed: { id: string; kind: 'claim' | 'approval' }[] = [];
    if (dropped.size === 0) return closed;
    for (const row of openRequestsStmt.all(missionId)) {
      const lines = storedLinesOf(ctx, row.id);
      const moot = [...new Set(lines.filter((l) => dropped.has(l.holdingId)).map((l) => l.riskId))];
      if (moot.length === 0) continue;
      const decision = JSON.stringify({ resolution: 'mission-changed', removed: moot });
      if (closeRequestStmt.run(now, actorUserId, decision, row.id).changes === 0) continue;
      const kind = row.kind === 'claim' ? 'claim' : 'approval';
      closed.push({ id: row.id, kind });
      record({
        kind: 'request',
        riskId: requestRiskIdsOf(row, lines)[0] ?? row.risk_id,
        holdingId: lines[0]?.holdingId ?? null,
        details: {
          request_id: row.id,
          request_kind: kind,
          state: 'refused',
          reason: 'mission-changed',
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
        if (before.expiresAt !== input.expiresAt) {
          // An end moved into the future, or removed, brings an expired mission back.
          if (input.expiresAt === null || input.expiresAt > now)
            reviveStmt.run(input.expiresAt, id);
          else setExpiry.run(input.expiresAt, now, id);
        }
        writeAccounts(id, input.accounts);
        const picked = new Set(input.accounts.flatMap((a) => a.labelIds));
        const dropped = new Set(
          before.accounts.flatMap((a) => a.labelIds).filter((labelId) => !picked.has(labelId)),
        );
        const missionLog = missionLogs.missionLogOfMission(id);
        const record = (event: NewEvent): void => {
          if (missionLog) missionLogs.recordEvent(missionLog.id, event, now);
        };
        const closed = closeMootRequests(id, dropped, input.actorUserId, now, record);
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
