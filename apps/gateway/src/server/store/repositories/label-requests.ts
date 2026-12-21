/**
 * The answers that change a mission or a label (spec §3.4), each written in the transaction that
 * decides the request: "add this label", an edit of the mission by the user who answers, with its
 * version; "grant this action" and "sort this resource", an edit of the account's sorting by that
 * user (a right on the label, a rule), written by the caller's `apply` through the sorting's own
 * writer, which joins this transaction.
 */
import { withImmediateTransaction } from '../db.ts';
import { nowIso, type RepoContext } from './context.ts';
import type {
  Iso,
  MissionAccountInput,
  MissionLogRecord,
  MissionRecord,
  RequestRecord,
  RequestSort,
} from '../types.ts';
import type { RequestDecisionOutcome, RequestDecisionResult } from './request-decision-types.ts';
import { createMissionLogPrimitives } from './mission-logs.ts';
import { createMissionCore } from './missions/core.ts';

/**
 * What the answer to a request for one more label (spec §3.3 bis) reads and does, inside
 * the transaction that decides it.
 */
export interface LabelDecisionContext {
  readonly request: RequestRecord;
  readonly now: Iso;
  /** The mission as it stands, read in this transaction. */
  missionNow(): MissionRecord;
  /**
   * Makes the mission's accounts and picks `accounts` (the mission edit's own writer,
   * `writeAccounts`), then records its version: cause `permission-request`, authored by the
   * user who answered. `accounts` is what that user's own edit judgement allowed (`judgeLabelGrant`).
   */
  writeAccounts(accounts: readonly MissionAccountInput[]): void;
  recordEvent(
    event: Parameters<ReturnType<typeof createMissionLogPrimitives>['recordEvent']>[1],
  ): void;
}

/** What the answer to "grant this action" or "sort this resource" sees inside its transaction. */
export interface SortingDecisionContext {
  readonly request: RequestRecord;
  readonly now: Iso;
  recordEvent(
    event: Parameters<ReturnType<typeof createMissionLogPrimitives>['recordEvent']>[1],
  ): void;
}

/** `decideOpenSync` of the requests repository: the shared open → decided step. */
type DecideOpen = <R extends RequestDecisionOutcome>(
  id: string,
  sort: RequestSort,
  decidedByUserId: string,
  now: Iso,
  apply: (request: RequestRecord, missionLog: MissionLogRecord | null) => R,
) => RequestDecisionResult<R>;

export function createLabelRequests(ctx: RepoContext, decideOpen: DecideOpen) {
  const { db } = ctx;
  const missionCore = createMissionCore(ctx);

  function labelContext(
    request: RequestRecord,
    missionLog: MissionLogRecord | null,
    decidedByUserId: string,
    now: Iso,
  ): LabelDecisionContext {
    return {
      request,
      now,
      missionNow: () => missionCore.requireMission(request.missionId),
      writeAccounts(accounts) {
        missionCore.writeAccounts(request.missionId, accounts);
        missionCore.touch.run(now, request.missionId);
        missionCore.versions.recordSync(
          request.missionId,
          { cause: 'permission-request', author: missionCore.byPerson(decidedByUserId) },
          now,
        );
      },
      recordEvent(event) {
        if (missionLog) createMissionLogPrimitives(ctx).recordEvent(missionLog.id, event, now);
      },
    };
  }

  return {
    /**
     * Decides an open "add this label", or a "reach this resource" whose yes adds a label, in one
     * `BEGIN IMMEDIATE` transaction: the state change and, for a yes, the label's pick and the
     * mission's version. `apply` is synchronous; if it throws, nothing is written.
     */
    async decideLabel<R extends RequestDecisionOutcome>(
      id: string,
      sort: 'add-label' | 'reach-resource',
      decidedByUserId: string,
      apply: (ctx: LabelDecisionContext) => R,
    ): Promise<RequestDecisionResult<R>> {
      const now = nowIso(ctx);
      return withImmediateTransaction(db, () =>
        decideOpen(id, sort, decidedByUserId, now, (request, missionLog) =>
          apply(labelContext(request, missionLog, decidedByUserId, now)),
        ),
      );
    },
    /**
     * Decides an open "grant this action", "sort this resource" or "reach this resource" (a yes
     * that sorts it, or writes nothing) in one `BEGIN IMMEDIATE` transaction: the state change and, for a yes, what `apply` writes (the account's sorting,
     * through its own writer). `apply` is synchronous; if it throws, nothing is written, so the
     * first answer settles and a second finds the request answered.
     */
    async decideSorting<R extends RequestDecisionOutcome>(
      id: string,
      sort: 'grant-action' | 'sort-resource' | 'reach-resource',
      decidedByUserId: string,
      apply: (ctx: SortingDecisionContext) => R,
    ): Promise<RequestDecisionResult<R>> {
      const now = nowIso(ctx);
      return withImmediateTransaction(db, () =>
        decideOpen(id, sort, decidedByUserId, now, (request, missionLog) =>
          apply({
            request,
            now,
            recordEvent(event) {
              if (missionLog) {
                createMissionLogPrimitives(ctx).recordEvent(missionLog.id, event, now);
              }
            },
          }),
        ),
      );
    },
  };
}
export type LabelRequestsRepo = ReturnType<typeof createLabelRequests>;
