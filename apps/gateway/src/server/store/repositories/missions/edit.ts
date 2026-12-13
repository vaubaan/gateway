import { withImmediateTransaction } from '../../db.ts';
import type {
  Gate,
  Iso,
  MissionPolicyEntry,
  MissionPolicyLineInput,
  MissionHoldingRecord,
  MissionRecord,
  NewEvent,
} from '../../types.ts';
import { nowIso, type RepoContext } from '../context.ts';
import { requestRiskIdsOf, storedLinesOf } from '../requests.ts';
import type { MissionCore } from './core.ts';
import { lineKey, trustLevelsJsonOf } from './rows.ts';
import type { MissionsRepo } from './types.ts';
import {
  assertAccountSelections,
  resolveAccountInputs,
  validateSets,
  type CheckedSetInput,
  type ResolvedAccountInput,
} from './validation.ts';

/**
 * The accounts an edit leaves exactly as stored: the same holdings, by id, each with the
 * same label and the same items. Pure.
 */
function settledAccountsOf(
  before: MissionRecord,
  given: readonly ResolvedAccountInput[],
): Set<string> {
  const settled = new Set<string>();
  for (const c of given) {
    const stored = before.accounts.find((b) => b.accountId === c.accountId);
    if (!stored || stored.holdings.length !== c.holdings.length) continue;
    const same = c.holdings.every((set) => {
      const was = stored.holdings.find((h) => h.id === set.id);
      if (!was || was.label !== (set.label ?? null)) return false;
      const items = new Set(set.resourceIds);
      return items.size === was.resourceIds.length && was.resourceIds.every((r) => items.has(r));
    });
    if (same) settled.add(c.accountId);
  }
  return settled;
}

/**
 * The accounts of an edit with, on each holding, only the lines it adds or changes: a
 * line stored on that holding with the same limits and gate is not checked again. Pure.
 */
function movingLinesOf(
  before: MissionRecord,
  given: readonly ResolvedAccountInput[],
): ResolvedAccountInput[] {
  const stored = new Map(before.policy.map((p) => [lineKey(p), p]));
  return given.map((c) => ({
    accountId: c.accountId,
    holdings: c.holdings.map((set) => ({
      ...set,
      policy: set.policy.filter((line) => {
        const was =
          set.id === undefined ? undefined : stored.get(lineKey({ ...line, holdingId: set.id }));
        return (
          !was ||
          was.quota !== line.quota ||
          was.rateLimit !== line.rateLimit ||
          was.rateWindowSeconds !== line.rateWindowSeconds ||
          was.gate !== line.gate
        );
      }),
    })),
  }));
}

export function createMissionEdit(ctx: RepoContext, core: MissionCore): Pick<MissionsRepo, 'edit'> {
  const { db } = ctx;
  const {
    insertAccount,
    insertSet,
    insertResource,
    setExpiry,
    touch,
    deleteResourceStmt,
    retireApprovalsStmt,
    missionLogs,
    versions,
    byPerson,
    requireMission,
    writeLine,
  } = core;
  const renameStmt = db.prepare<[string, string]>('UPDATE missions SET name = ? WHERE id = ?');
  // Every expression of an UPDATE reads the row as it was: `closed_at` sees the old status.
  const reviveStmt = db.prepare<[string | null, string]>(
    `UPDATE missions SET expires_at = ?,
       status = CASE WHEN status = 'expired' THEN 'active' ELSE status END,
       closed_at = CASE WHEN status = 'expired' THEN NULL ELSE closed_at END
     WHERE id = ?`,
  );
  const updateSetStmt = db.prepare<[number, string | null, number, string | null, string]>(
    `UPDATE mission_holdings SET position = ?, label_id = ?, unlabelled = ?, trust_levels_json = ?
     WHERE id = ?`,
  );
  const deleteSetStmt = db.prepare<[string]>('DELETE FROM mission_holdings WHERE id = ?');
  // A trust level an edit changes restarts the count of its raise proposal (§4.7).
  const levelChangedStmt = db.prepare<[string, string, string, string]>(
    `INSERT INTO mission_trust_marks (mission_id, holding_id, macro_action_id, level_changed_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (holding_id, macro_action_id) DO UPDATE SET level_changed_at = excluded.level_changed_at`,
  );
  const deleteAccountStmt = db.prepare<[string, string]>(
    'DELETE FROM mission_accounts WHERE mission_id = ? AND account_id = ?',
  );
  const moveResourceStmt = db.prepare<[string, string, string]>(
    'UPDATE mission_resources SET holding_id = ? WHERE mission_id = ? AND resource_id = ?',
  );
  const deleteLineStmt = db.prepare<[string, string]>(
    'DELETE FROM mission_policy WHERE holding_id = ? AND risk_id = ?',
  );
  const updateLineStmt = db.prepare<[number, number, number, string, string, string]>(
    `UPDATE mission_policy SET quota = ?, rate_limit = ?, rate_window_seconds = ?, gate = ?
     WHERE holding_id = ? AND risk_id = ?`,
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

  function sameLimits(a: MissionPolicyLineInput, b: MissionPolicyLineInput): boolean {
    return (
      a.quota === b.quota &&
      a.rateLimit === b.rateLimit &&
      a.rateWindowSeconds === b.rateWindowSeconds
    );
  }

  /** The limits and gate of a line, as an event names them. */
  function lineDetails(p: MissionPolicyLineInput): {
    quota: number;
    rate_limit_max: number;
    rate_window_seconds: number;
    gate: Gate;
  } {
    return {
      quota: p.quota,
      rate_limit_max: p.rateLimit,
      rate_window_seconds: p.rateWindowSeconds,
      gate: p.gate,
    };
  }

  /** The open claims and approval requests about a removed line, closed. In-transaction. */
  function closeMootRequests(
    missionId: string,
    gone: ReadonlySet<string>,
    actorUserId: string,
    now: Iso,
    record: (event: NewEvent) => void,
  ): { id: string; kind: 'claim' | 'approval' }[] {
    const closed: { id: string; kind: 'claim' | 'approval' }[] = [];
    if (gone.size === 0) return closed;
    for (const row of openRequestsStmt.all(missionId)) {
      const lines = storedLinesOf(ctx, row.id);
      const moot = [...new Set(lines.filter((l) => gone.has(lineKey(l))).map((l) => l.riskId))];
      if (moot.length === 0) continue;
      const decision = JSON.stringify({ resolution: 'mission-changed', removed: moot });
      if (closeRequestStmt.run(now, actorUserId, decision, row.id).changes === 0) continue;
      // `openRequestsStmt` reads claims and approval requests only.
      closed.push({ id: row.id, kind: row.kind === 'claim' ? 'claim' : 'approval' });
      record({
        kind: 'request',
        riskId: requestRiskIdsOf(row, lines)[0] ?? row.risk_id,
        holdingId: lines[0]?.holdingId ?? null,
        details: {
          request_id: row.id,
          request_kind: row.kind === 'claim' ? 'claim' : 'approval',
          state: 'refused',
          reason: 'mission-changed',
        },
      });
    }
    return closed;
  }

  /** A set of a write, with the id it is stored under. */
  interface PlannedSet {
    readonly id: string;
    readonly kept: boolean;
    readonly position: number;
    readonly accountId: string;
    readonly input: CheckedSetInput;
  }

  return {
    async edit(id, raw) {
      const now = nowIso(ctx);
      return withImmediateTransaction(db, () => {
        const before = requireMission(id);
        if (
          before.creatorUserId !== raw.actorUserId ||
          before.status === 'revoked' ||
          !raw.unchanged(before)
        ) {
          return null;
        }
        // An account given flat keeps its one stored set.
        const given = resolveAccountInputs(ctx, raw.accounts, raw.policy).map(
          (c, i): ResolvedAccountInput => {
            const line = raw.accounts[i];
            const flat = line !== undefined && !('holdings' in line);
            const stored = before.accounts.find((b) => b.accountId === c.accountId);
            const [only] = stored?.holdings ?? [];
            const [set] = c.holdings;
            return flat && only && set && stored?.holdings.length === 1
              ? { ...c, holdings: [{ ...set, id: only.id }] }
              : c;
          },
        );
        // Only what the edit moves is checked again: the lines it adds or changes, the
        // accounts whose holdings it changes (intent scope-a-mission-with-my-own-labels).
        validateSets(ctx, movingLinesOf(before, given));
        const input = {
          ...raw,
          accounts: assertAccountSelections(ctx, given, settledAccountsOf(before, given)),
        };
        if (before.name !== input.name) renameStmt.run(input.name, id);
        if (before.expiresAt !== input.expiresAt) {
          // An end moved into the future, or removed, brings an expired mission back.
          if (input.expiresAt === null || input.expiresAt > now)
            reviveStmt.run(input.expiresAt, id);
          else setExpiry.run(input.expiresAt, now, id);
        }

        // ── Which set is which: a stored id on the same account keeps its set. ──
        const stored = new Map<string, { accountId: string; set: MissionHoldingRecord }>();
        for (const c of before.accounts) {
          for (const set of c.holdings) stored.set(set.id, { accountId: c.accountId, set });
        }
        const planned: PlannedSet[] = input.accounts.flatMap((c) =>
          c.holdings.map((set, index): PlannedSet => {
            const kept = set.id !== undefined && stored.get(set.id)?.accountId === c.accountId;
            return {
              id: kept && set.id !== undefined ? set.id : ctx.newId(),
              kept,
              position: index + 1,
              accountId: c.accountId,
              input: set,
            };
          }),
        );
        const keptIds = new Set(planned.filter((p) => p.kept).map((p) => p.id));
        const nextAccounts = new Set(input.accounts.map((c) => c.accountId));

        const missionLog = missionLogs.missionLogOfMission(id);
        const record = (event: NewEvent): void => {
          if (missionLog) missionLogs.recordEvent(missionLog.id, event, now);
        };
        const actorUserId = input.actorUserId;

        // ── The lines removed go first, while their sets still exist. ──
        const linesBefore = new Map(before.policy.map((p) => [lineKey(p), p]));
        const linesAfter = new Map<string, MissionPolicyEntry>();
        for (const set of planned) {
          for (const line of set.input.policy) {
            const entry: MissionPolicyEntry = { ...line, holdingId: set.id };
            linesAfter.set(lineKey(entry), entry);
          }
        }
        const removed = before.policy.filter((p) => !linesAfter.has(lineKey(p)));
        for (const p of removed) {
          deleteLineStmt.run(p.holdingId, p.riskId);
          // An approval must not survive the removal and re-addition of its risk.
          retireApprovalsStmt.run(now, id, p.riskId, p.riskId);
          record({
            kind: 'permission-removed',
            riskId: p.riskId,
            holdingId: p.holdingId,
            actorUserId,
            details: lineDetails(p),
          });
        }

        // ── The sets and their resources. Order matters: a resource row always names a
        // set that exists.
        const removedSets = [...stored.entries()].filter(([setId]) => !keptIds.has(setId));
        for (const c of input.accounts) {
          if (!before.accounts.some((b) => b.accountId === c.accountId)) {
            insertAccount.run(id, c.accountId);
          }
        }
        for (const set of planned) {
          if (set.kept) continue;
          insertSet.run(
            set.id,
            id,
            set.accountId,
            set.position,
            set.input.labelId,
            set.input.unlabelled ? 1 : 0,
            trustLevelsJsonOf(set.input),
          );
        }
        for (const c of before.accounts) {
          if (nextAccounts.has(c.accountId)) continue;
          // Its sets, resources and lines go with it (foreign keys, ON DELETE CASCADE).
          deleteAccountStmt.run(id, c.accountId);
        }
        const placedBefore = new Map<string, string>();
        for (const c of before.accounts) {
          if (!nextAccounts.has(c.accountId)) continue;
          for (const set of c.holdings) {
            for (const resourceId of set.resourceIds) placedBefore.set(resourceId, set.id);
          }
        }
        const placedAfter = new Map<string, PlannedSet>();
        for (const set of planned) {
          for (const resourceId of set.input.resourceIds) placedAfter.set(resourceId, set);
        }
        for (const [resourceId] of placedBefore) {
          if (!placedAfter.has(resourceId)) deleteResourceStmt.run(id, resourceId);
        }
        for (const [resourceId, set] of placedAfter) {
          const was = placedBefore.get(resourceId);
          if (was === undefined) insertResource.run(id, set.accountId, resourceId, set.id, 'edit');
          else if (was !== set.id) moveResourceStmt.run(set.id, id, resourceId);
        }
        for (const [setId, { accountId }] of removedSets) {
          if (nextAccounts.has(accountId)) deleteSetStmt.run(setId);
        }
        for (const set of planned) {
          if (!set.kept) continue;
          const was = stored.get(set.id)?.set;
          const trustLevels = trustLevelsJsonOf(set.input);
          if (
            !was ||
            was.position !== set.position ||
            was.label !== (set.input.label ?? null) ||
            trustLevelsJsonOf(was) !== trustLevels
          ) {
            updateSetStmt.run(
              set.position,
              set.input.labelId,
              set.input.unlabelled ? 1 : 0,
              trustLevels,
              set.id,
            );
          }
          if (was) {
            const before = was.trustLevels ?? {};
            const after = set.input.trustLevels ?? {};
            for (const macroActionId of new Set([...Object.keys(before), ...Object.keys(after)])) {
              if (before[macroActionId] !== after[macroActionId]) {
                levelChangedStmt.run(id, set.id, macroActionId, now);
              }
            }
          }
        }

        // ── The lines added or changed. ──
        for (const [key, p] of linesAfter) {
          const old = linesBefore.get(key);
          if (!old) {
            writeLine(id, p.holdingId, p);
            record({
              kind: 'permission-added',
              riskId: p.riskId,
              holdingId: p.holdingId,
              actorUserId,
              details: lineDetails(p),
            });
            continue;
          }
          const limitsMove = !sameLimits(old, p);
          if (!limitsMove && old.gate === p.gate) continue;
          updateLineStmt.run(
            p.quota,
            p.rateLimit,
            p.rateWindowSeconds,
            p.gate,
            p.holdingId,
            p.riskId,
          );
          if (limitsMove) {
            const windowMoves = old.rateWindowSeconds !== p.rateWindowSeconds;
            record({
              kind: 'limits-changed',
              riskId: p.riskId,
              holdingId: p.holdingId,
              actorUserId,
              details: {
                quota: p.quota,
                quota_before: old.quota,
                rate_limit_max: p.rateLimit,
                rate_limit_max_before: old.rateLimit,
                ...(windowMoves
                  ? {
                      rate_window_seconds: p.rateWindowSeconds,
                      rate_window_seconds_before: old.rateWindowSeconds,
                    }
                  : {}),
              },
            });
          }
          if (old.gate !== p.gate) {
            record({
              kind: 'gate-changed',
              riskId: p.riskId,
              holdingId: p.holdingId,
              actorUserId,
              details: { gate: p.gate, gate_before: old.gate },
            });
          }
        }
        const gone = new Set(removed.map(lineKey));
        const closed = closeMootRequests(id, gone, actorUserId, now, record);
        touch.run(now, id);
        record(input.summary(closed.length));
        versions.recordSync(
          id,
          input.restoredFrom === undefined
            ? {
                cause: 'edit',
                author:
                  input.viaMissionId !== undefined
                    ? { kind: 'mission', missionId: input.viaMissionId, userId: actorUserId }
                    : byPerson(actorUserId),
              }
            : {
                cause: 'rollback',
                author: byPerson(actorUserId),
                restoredFrom: input.restoredFrom,
              },
          now,
        );
        return { before, mission: requireMission(id), closedRequests: closed };
      });
    },
  };
}
