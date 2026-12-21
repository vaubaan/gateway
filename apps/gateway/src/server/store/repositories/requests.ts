import { createLabelRequests, type LabelRequestsRepo } from './label-requests.ts';
import { accountOfLines, accountRequestReads } from './request-account.ts';
import { withImmediateTransaction } from '../db.ts';
import { openSealedColumn, sealText, type Encryptor } from '../encryptor.ts';
import { InvariantError, NotFoundError } from '../errors.ts';
import type {
  AnsweredRequest,
  Iso,
  NewEvent,
  RequestSort,
  RequestLine,
  RequestRecord,
  RiskId,
  MissionLogRecord,
} from '../types.ts';
import { insertApprovalSync, riskIdsColumn } from './approvals.ts';
import { nowIso, parseEnum, requireRow, toJson, type RepoContext } from './context.ts';
import { MISSION_STATUSES } from './enums.ts';
import type { AuditRepo } from './audit.ts';
import { policyLineKey, type PolicyLineKey } from '@vaubaan/shared';

import { createMissionLogPrimitives, type EventScope } from './mission-logs.ts';
import { missionScopePiece } from './audit-sql.ts';
import { raiseRequestSync, type RaisedRequest } from './request-raise.ts';
import {
  ACTIONLESS,
  COLUMNS,
  getRequestRecord,
  toRecord,
  type RequestRow,
} from './request-rows.ts';

/**
 * Approval-request arguments sealed ahead of a transaction. The request id is fixed
 * here because it is the associated data of the blob; `raiseRequest` inside
 * `decideAndDecrement` (synchronous) consumes the prepared value.
 */
export interface PreparedArguments {
  readonly requestId: string;
  readonly blob: Buffer;
  readonly keyVersion: number;
}

export interface RequestInput {
  readonly missionId: string;
  readonly missionLogId?: string | null;
  readonly sort: RequestSort;
  /**
   * The action asked about: the counter's for "reset the counter", the first of `riskIds`
   * for "approve this call" and "grant this action". Absent for a sort about no action
   * ("add this label", "sort this resource").
   */
  readonly riskId?: RiskId;
  /**
   * "Approve this call": every gated risk of the call (spec §3.5 "one request covers the
   * call"). Absent: the one risk of `riskId`. Refused for a reset, which is about one risk.
   */
  readonly riskIds?: readonly RiskId[];
  /**
   * The (label, risk) lines of the request (risk model §4.7): a reset, its one line; an
   * approval, each gated line of the labels the call was judged against; a grant, the
   * missing one. Every risk of the lines is one of `riskIds` (or `riskId`). Absent: each
   * risk in every label of the mission that grants it.
   */
  readonly lines?: readonly RequestLine[];
  /** The refused call: mandatory for "approve this call". */
  readonly tool?: string | null;
  readonly fingerprint?: string | null;
  readonly expiresAt: Iso;
  /**
   * The account the request touches, when its lines name none ("add this label", "sort this
   * resource"). Absent: the account of the labels its lines name.
   */
  readonly accountId?: string;
  /** "Add this label": the label it asks for. */
  readonly labelId?: string;
  /** "Sort this resource": the resource; "add this label": the resource the call cited. */
  readonly resourceId?: string;
  /** "Reach this resource": the type and the ref the agent's call gave, nothing found. */
  readonly cited?: { readonly type: string; readonly ref: string };
}

/** Input of the asynchronous `create`: clear arguments, sealed by the repository. */
export interface CreateRequestInput extends RequestInput {
  readonly arguments?: unknown;
}

/** Input of the synchronous in-transaction insert: arguments already sealed. */
export interface InsertRequestInput extends RequestInput {
  readonly prepared?: PreparedArguments | null;
}

// The decision contexts and results: `request-decision-types.ts`.
export type {
  ApprovalDecisionContext,
  ClaimDecisionContext,
  ClaimDecisionOutcome,
  ClaimDecisionResult,
  RequestDecisionOutcome,
  RequestDecisionResult,
  StoredMissionFacts,
} from './request-decision-types.ts';
import type {
  ApprovalDecisionContext,
  ClaimDecisionContext,
  ClaimDecisionOutcome,
  ClaimDecisionResult,
  RequestDecisionOutcome,
  RequestDecisionResult,
  StoredMissionFacts,
} from './request-decision-types.ts';

/**
 * A request's held arguments are read with its mission: never by the request id alone
 * (security audit 2026-10-31, L8). A request of another mission reads as missing.
 */
export interface RequestKey {
  readonly missionId: string;
  readonly requestId: string;
}

export interface RequestsRepo extends LabelRequestsRepo {
  create(input: CreateRequestInput): Promise<RequestRecord>;
  /**
   * Raises the request a refusal outside the budget opens (`raiseRequestSync`), in one
   * transaction: on the mission's log when none is given, with its `request` event when it is
   * opened (the refused call's tool and fingerprint).
   */
  raise(input: CreateRequestInput): Promise<RaisedRequest>;
  /**
   * Stores the agent's reason on a request of its mission, the last replacing the one before,
   * and writes one `request-reason-added` audit entry. `null` when the request is not this
   * mission's, or no longer open (answered or expired): nothing written.
   */
  setReason(
    missionId: string,
    requestId: string,
    reason: string,
    now: Iso,
  ): Promise<RequestRecord | null>;
  /** Seals arguments for a request that a decision transaction will drop. */
  prepareArguments(args: unknown): Promise<PreparedArguments>;
  getById(id: string): Promise<RequestRecord | null>;
  /**
   * Open requests touching one of these accounts, oldest first: the inbox of their
   * users (spec §3.6). A request of the old model, which touches none, never shows.
   */
  listOpenForAccounts(accountIds: readonly string[]): Promise<RequestRecord[]>;
  /**
   * Requests touching one of these accounts that a decision or the expiry closed at or after
   * `since`, latest first: what their users' "Answered today" counts.
   */
  listClosedForAccounts(accountIds: readonly string[], since: Iso): Promise<RequestRecord[]>;
  /** Every open "reach this resource" (the mission's, read apart: `requests/answerers.ts`). */
  listOpenReach(): Promise<RequestRecord[]>;
  /** Every "reach this resource" a decision or the expiry closed at or after `since`. */
  listClosedReach(since: Iso): Promise<RequestRecord[]>;
  listForMission(missionId: string): Promise<RequestRecord[]>;
  /**
   * The resets and approvals of a mission a person granted or refused, latest
   * answer first, at most `limit` (`requests/usual-answer.ts`). One a change of the mission
   * closed (`mission-changed`) or that expired is not an answer.
   */
  answeredOf(missionId: string, limit: number): Promise<AnsweredRequest[]>;
  /**
   * How many requests still wait for an answer (open and not past their expiry at
   * `now`) per mission of a reader's scope, for Activity's Overview. A mission with
   * none has no entry.
   */
  countOpenInScope(scope: EventScope, now: Iso): Promise<Map<string, number>>;
  /**
   * Decrypts the held arguments for the creator's page. Null once erased, and null for
   * a request that is no longer open — decided, or past its expiry even when the
   * sweeper has not erased the blob yet.
   */
  getArguments(key: RequestKey): Promise<unknown>;
  /**
   * Decides an open claim and applies the creator's resolution in one `BEGIN IMMEDIATE`
   * transaction: the state change, the counter / expiry effects done through the
   * context, and the events. `apply` must be synchronous; if it throws, nothing is
   * written. A request that is not a reset is an `InvariantError`.
   */
  decideClaim<R extends ClaimDecisionOutcome>(
    id: string,
    decidedByUserId: string,
    apply: (ctx: ClaimDecisionContext) => R,
  ): Promise<ClaimDecisionResult<R>>;
  /**
   * Decides an open approval request in one `BEGIN IMMEDIATE` transaction: the state
   * change, the erasure of the sealed arguments, the approval or the gate opening done
   * through the context, and the events. `apply` must be synchronous; if it throws,
   * nothing is written and the arguments stay sealed. A request that is not "approve this
   * call" is an `InvariantError`.
   */
  decideApproval<R extends RequestDecisionOutcome>(
    id: string,
    decidedByUserId: string,
    apply: (ctx: ApprovalDecisionContext) => R,
  ): Promise<RequestDecisionResult<R>>;
  /**
   * Sweeper: flips open requests past their expiry to `expired`, erases their sealed
   * arguments, and records one `request` event (`state: 'expired'`) per request on its
   * mission log. Returns the expired requests.
   */
  sweepExpired(): Promise<RequestRecord[]>;
}

export function requestAd(id: string): string {
  return `request:${id}`;
}

export async function prepareRequestArguments(
  encryptor: Encryptor,
  requestId: string,
  args: unknown,
): Promise<PreparedArguments> {
  const sealed = await sealText(encryptor, requestAd(requestId), JSON.stringify(args));
  return { requestId, blob: sealed.blob, keyVersion: sealed.keyVersion };
}

const INSERT_OPEN = `INSERT INTO requests (id, mission_id, mission_log_id, sort, state, risk_id,
    risk_ids_json, tool, fingerprint, args_blob, key_version, created_at, expires_at, label_id,
    resource_id, cited_type, cited_ref)
  VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Synchronous insert, meant to run inside an already-open write transaction. */
export function insertRequestSync(
  ctx: RepoContext,
  input: InsertRequestInput,
  now: Iso,
): RequestRecord {
  if (input.sort === 'approve-call' && (!input.tool || !input.fingerprint)) {
    throw new InvariantError('an approval request carries a tool and a fingerprint');
  }
  if (input.sort === 'reset-counter' && input.riskIds !== undefined) {
    throw new InvariantError('a reset is about one risk');
  }
  const actionless = ACTIONLESS.has(input.sort);
  if (actionless && (input.riskId !== undefined || input.riskIds?.length || input.lines?.length)) {
    throw new InvariantError(`a request '${input.sort}' is about no action`);
  }
  // "Reach this resource" belongs to the mission: its account is the agent's, if it named one.
  if (actionless && input.sort !== 'reach-resource' && !input.accountId) {
    throw new InvariantError(`a request '${input.sort}' names its account`);
  }
  if ((input.sort === 'reach-resource') !== (input.cited !== undefined)) {
    throw new InvariantError(
      'a request to reach a resource, and it alone, names what the call cited',
    );
  }
  if (input.sort === 'reach-resource' && (input.labelId || input.resourceId)) {
    throw new InvariantError('a request to reach a resource names nothing the gateway found');
  }
  if (input.sort === 'add-label' && !input.labelId) {
    throw new InvariantError('a request to add a label names it');
  }
  if (input.sort === 'sort-resource' && !input.resourceId) {
    throw new InvariantError('a request to sort a resource names it');
  }
  const riskId = input.riskId ?? null;
  if (!actionless && riskId === null) {
    throw new InvariantError(`a request '${input.sort}' names its action`);
  }
  // An approval or a grant lists its risks; a reset stores none (its risk is `risk_id`);
  // a sort about no action, none either.
  const risks =
    riskId !== null && input.sort !== 'reset-counter'
      ? riskIdsColumn(input.riskIds ?? [riskId])
      : null;
  if (risks !== null && risks.riskId !== riskId) {
    throw new InvariantError('the risk of a request is the first of its risks');
  }
  const listed = new Set(riskId === null ? [] : (input.riskIds ?? [riskId]));
  const lines = actionless
    ? []
    : (input.lines ??
      [...listed].flatMap((risk) =>
        ctx.db
          .prepare<[string, string], { holding_id: string }>(
            // The labels the mission picks that grant the risk, in `labelHoldingsOf`'s order.
            `SELECT g.label_id AS holding_id FROM label_rights g
             JOIN mission_labels m ON m.label_id = g.label_id
             JOIN labels l ON l.id = g.label_id
           WHERE m.mission_id = ? AND g.risk_id = ? ORDER BY m.account_id, l.created_at, l.id`,
          )
          .all(input.missionId, risk)
          .map((row) => ({ holdingId: row.holding_id, riskId: risk })),
      ));
  if (input.sort === 'reset-counter' && lines.length > 1) {
    throw new InvariantError('a reset is about one line: its risk in one label');
  }
  if (lines.some((line) => !listed.has(line.riskId))) {
    throw new InvariantError('a line of a request names a risk the request does not list');
  }
  const id = input.prepared?.requestId ?? ctx.newId();
  ctx.db
    .prepare<
      [
        string,
        string,
        string | null,
        string,
        string | null,
        string | null,
        string | null,
        string | null,
        Buffer | null,
        number | null,
        string,
        string,
        string | null,
        string | null,
        string | null,
        string | null,
      ]
    >(INSERT_OPEN)
    .run(
      id,
      input.missionId,
      input.missionLogId ?? null,
      input.sort,
      riskId,
      risks?.json ?? null,
      input.tool ?? null,
      input.fingerprint ?? null,
      input.prepared?.blob ?? null,
      input.prepared?.keyVersion ?? null,
      now,
      input.expiresAt,
      input.labelId ?? null,
      input.resourceId ?? null,
      input.cited?.type ?? null,
      input.cited?.ref ?? null,
    );
  const insertLine = ctx.db.prepare<[string, string, string]>(
    `INSERT INTO request_lines (request_id, holding_id, risk_id) VALUES (?, ?, ?)
     ON CONFLICT DO NOTHING`,
  );
  for (const line of lines) insertLine.run(id, line.holdingId, line.riskId);
  ctx.db
    .prepare<[string | null, string]>('UPDATE requests SET account_id = ? WHERE id = ?')
    .run(input.accountId ?? (input.sort === 'reach-resource' ? null : accountOfLines(ctx, id)), id);
  return requireRow(getRequestRecord(ctx, id) ?? undefined, 'request', id);
}

export function createRequestsRepo(
  ctx: RepoContext,
  audit: Pick<AuditRepo, 'append'>,
): RequestsRepo {
  const { db } = ctx;
  const forMission = db.prepare<[string], RequestRow>(
    `SELECT ${COLUMNS} FROM requests r WHERE r.mission_id = ? ORDER BY r.created_at`,
  );
  const answered = db.prepare<[string, number], { created_at: string; decided_at: string }>(
    `SELECT created_at, decided_at FROM requests
     WHERE mission_id = ? AND sort IN ('reset-counter', 'approve-call')
       AND state IN ('granted', 'refused')
       AND decided_by_user_id IS NOT NULL AND decided_at IS NOT NULL
       AND COALESCE(json_extract(decision_json, '$.resolution'), '') <> 'mission-changed'
     ORDER BY decided_at DESC LIMIT ?`,
  );
  const blobOf = db.prepare<
    [string, string],
    { args_blob: Buffer | null; key_version: number | null; state: string; expires_at: string }
  >(
    'SELECT args_blob, key_version, state, expires_at FROM requests WHERE mission_id = ? AND id = ?',
  );
  const decideOpen = db.prepare<[string, string, string, string | null, string]>(
    `UPDATE requests SET state = ?, decided_at = ?, decided_by_user_id = ?, decision_json = ?,
       args_blob = NULL, key_version = NULL
     WHERE id = ? AND state = 'open'`,
  );
  const overdue = db.prepare<[string], RequestRow>(
    `SELECT ${COLUMNS} FROM requests r WHERE r.state = 'open' AND r.expires_at <= ? ORDER BY r.created_at`,
  );
  const expireOne = db.prepare<[string]>(
    `UPDATE requests SET state = 'expired', args_blob = NULL, key_version = NULL
     WHERE id = ? AND state = 'open'`,
  );
  // Mission logs, counters and events belong to the mission logs repository: its primitives run
  // here, inside this repository's transactions.
  const missionLogs = createMissionLogPrimitives(ctx);
  const missionFacts = db.prepare<[string], { status: string }>(
    'SELECT status FROM missions WHERE id = ?',
  );

  /** The mission of a request as the store holds it now. In-transaction. */
  function missionFactsSync(missionId: string): StoredMissionFacts {
    const row = requireRow(missionFacts.get(missionId), 'mission', missionId);
    return {
      status: parseEnum(MISSION_STATUSES, row.status, 'missions.status'),
    };
  }

  /** Flips one overdue request and leaves its trace on the mission log. In-transaction. */
  function expireSync(request: RequestRecord, now: Iso): RequestRecord {
    expireOne.run(request.id);
    const missionLog = missionLogs.missionLogOfMission(request.missionId);
    if (missionLog) {
      missionLogs.recordEvent(
        missionLog.id,
        {
          kind: 'request',
          riskId: request.riskId,
          holdingId: request.lines[0]?.holdingId ?? null,
          details: { request_id: request.id, request_sort: request.sort, state: 'expired' },
        } satisfies NewEvent,
        now,
      );
    }
    return requireRow(getRequestRecord(ctx, request.id) ?? undefined, 'request', request.id);
  }

  function claimContext(
    request: RequestRecord,
    missionLog: MissionLogRecord | null,
    now: Iso,
  ): ClaimDecisionContext {
    const read = (periodStart: Iso): Map<PolicyLineKey, number> =>
      new Map(
        missionLog
          ? missionLogs
              .countersOfPeriod(missionLog.id, periodStart)
              .map((c) => [policyLineKey(c.holdingId, c.riskId), c.consumed])
          : [],
      );
    return {
      request,
      mission: missionFactsSync(request.missionId),
      missionLog,
      now,
      counters: read,
      resetCounter(periodStart, line) {
        if (!missionLog) return 0;
        const held = read(periodStart).get(policyLineKey(line.holdingId, line.riskId)) ?? 0;
        // A conditional write: it gives back exactly what was read, or nothing — both
        // happen inside this transaction.
        if (held < 1 || !missionLogs.creditCounter(missionLog.id, periodStart, line, held))
          return 0;
        return held;
      },
      recordEvent(event) {
        return missionLog ? missionLogs.recordEvent(missionLog.id, event, now) : null;
      },
    };
  }

  function approvalContext(
    request: RequestRecord,
    missionLog: MissionLogRecord | null,
    now: Iso,
  ): ApprovalDecisionContext {
    const { tool, fingerprint } = request;
    if (!tool || !fingerprint) {
      throw new InvariantError(`approval request ${request.id} has no tool or fingerprint`);
    }
    return {
      request,
      mission: missionFactsSync(request.missionId),
      missionLog,
      now,
      createApproval(expiresAt) {
        return insertApprovalSync(
          ctx,
          {
            missionId: request.missionId,
            requestId: request.id,
            riskIds: request.riskIds,
            tool,
            fingerprint,
            expiresAt,
          },
          now,
        );
      },
      recordEvent(event) {
        return missionLog ? missionLogs.recordEvent(missionLog.id, event, now) : null;
      },
    };
  }

  /**
   * The shared frame of a decision: the request must be of `sort`, still open
   * and unexpired (an overdue one is expired here); `apply` runs, then the conditional
   * update stores the decision and erases the sealed arguments. One transaction.
   */
  function decideOpenSync<R extends RequestDecisionOutcome>(
    id: string,
    sort: RequestSort,
    decidedByUserId: string,
    now: Iso,
    apply: (request: RequestRecord, missionLog: MissionLogRecord | null) => R,
  ): RequestDecisionResult<R> {
    const request = getRequestRecord(ctx, id);
    if (!request) throw new NotFoundError('request', id);
    if (request.sort !== sort) {
      throw new InvariantError(`request ${id} is not of sort '${sort}' (sort '${request.sort}')`);
    }
    if (request.state !== 'open') return { status: 'not-open', request };
    if (request.expiresAt <= now) {
      return { status: 'not-open', request: expireSync(request, now), expired: true };
    }
    const outcome = apply(request, missionLogs.missionLogOfMission(request.missionId));
    decideOpen.run(outcome.state, now, decidedByUserId, toJson(outcome.decision), id);
    return {
      status: 'decided',
      request: requireRow(getRequestRecord(ctx, id) ?? undefined, 'request', id),
      outcome,
    };
  }

  async function prepareArguments(args: unknown): Promise<PreparedArguments> {
    return prepareRequestArguments(ctx.encryptor, ctx.newId(), args);
  }

  // Only an open request that has not expired takes a reason: a decision or the expiry that
  // lands just before the write keeps the request as it was answered.
  const reasonOf = db.prepare<[string, string, string], { reason: string | null }>(
    "SELECT reason FROM requests WHERE mission_id = ? AND id = ? AND state = 'open' AND expires_at > ?",
  );
  const writeReason = db.prepare<[string, string, string]>(
    'UPDATE requests SET reason = ? WHERE mission_id = ? AND id = ?',
  );
  const creatorOf = db.prepare<[string], { creator_user_id: string }>(
    'SELECT creator_user_id FROM missions WHERE id = ?',
  );

  return {
    ...createLabelRequests(ctx, decideOpenSync),
    prepareArguments,
    async create(input) {
      const { arguments: args, ...rest } = input;
      const prepared = args === undefined ? null : await prepareArguments(args);
      const now = nowIso(ctx);
      return withImmediateTransaction(db, () => insertRequestSync(ctx, { ...rest, prepared }, now));
    },
    async raise(input) {
      const { arguments: args, ...rest } = input;
      const prepared = args === undefined ? null : await prepareArguments(args);
      const now = nowIso(ctx);
      return withImmediateTransaction(db, () => {
        const missionLog = missionLogs.missionLogOfMission(input.missionId);
        const raised = raiseRequestSync(
          ctx,
          { ...rest, missionLogId: rest.missionLogId ?? missionLog?.id ?? null, prepared },
          now,
        );
        if (raised.status === 'raised' && raised.opened && missionLog && input.tool) {
          const { record } = raised;
          missionLogs.recordEvent(
            missionLog.id,
            {
              kind: 'request',
              riskId: record.riskId,
              holdingId: record.lines[0]?.holdingId ?? null,
              details: {
                request_id: record.id,
                request_sort: record.sort,
                tool: input.tool,
                fingerprint: input.fingerprint ?? '',
              },
            } satisfies NewEvent,
            now,
          );
        }
        return raised;
      });
    },
    async setReason(missionId, requestId, reason, now) {
      const before = withImmediateTransaction(db, () => {
        const row = reasonOf.get(missionId, requestId, now);
        if (!row) return null;
        writeReason.run(reason, missionId, requestId);
        return row;
      });
      if (!before) return null;
      // The agent's text stays on the request: the trail says a reason was given, never what.
      // `user_id`: the mission's creator, the trail's "by" for an act no person made.
      await audit.append({
        kind: 'admin',
        ts: now,
        user_id: requireRow(creatorOf.get(missionId), 'mission', missionId).creator_user_id,
        act: 'request-reason-added',
        object: { type: 'request', id: requestId },
        before: null,
        after: { mission_id: missionId, replaced: before.reason !== null },
      });
      return getRequestRecord(ctx, requestId);
    },
    async getById(id) {
      return getRequestRecord(ctx, id);
    },
    ...accountRequestReads<RequestRow, RequestRecord>(ctx, COLUMNS, (row) => toRecord(ctx, row)),
    async listForMission(missionId) {
      return forMission.all(missionId).map((row) => toRecord(ctx, row));
    },
    async answeredOf(missionId, limit) {
      return answered
        .all(missionId, limit)
        .map((row) => ({ createdAt: row.created_at, decidedAt: row.decided_at }));
    },
    async countOpenInScope(scope, now) {
      const scoped = missionScopePiece('mission_id', scope);
      const rows = db
        .prepare<string[], { mission_id: string; n: number }>(
          `SELECT mission_id, COUNT(*) AS n FROM requests
           WHERE state = 'open' AND expires_at > ? AND ${scoped.sql}
           GROUP BY mission_id`,
        )
        .all(now, ...scoped.params);
      return new Map(rows.map((r) => [r.mission_id, r.n]));
    },
    async getArguments({ missionId, requestId: id }) {
      const row = requireRow(blobOf.get(missionId, id), 'request', id);
      // Held for the lifetime of the request (spec §3.5): an overdue request the
      // sweeper has not reached yet is not opened either.
      if (row.state !== 'open' || row.expires_at <= nowIso(ctx)) return null;
      const text = await openSealedColumn(
        ctx.encryptor,
        requestAd(id),
        row.args_blob,
        row.key_version,
      );
      return text === null ? null : (JSON.parse(text) as unknown);
    },
    async decideClaim(id, decidedByUserId, apply) {
      const now = nowIso(ctx);
      return withImmediateTransaction(db, () =>
        decideOpenSync(id, 'reset-counter', decidedByUserId, now, (request, missionLog) =>
          apply(claimContext(request, missionLog, now)),
        ),
      );
    },
    async decideApproval(id, decidedByUserId, apply) {
      const now = nowIso(ctx);
      return withImmediateTransaction(db, () =>
        decideOpenSync(id, 'approve-call', decidedByUserId, now, (request, missionLog) =>
          apply(approvalContext(request, missionLog, now)),
        ),
      );
    },
    async sweepExpired() {
      const now = nowIso(ctx);
      return withImmediateTransaction(db, () =>
        overdue
          .all(now)
          .map((row) => toRecord(ctx, row))
          .map((request) => expireSync(request, now)),
      );
    },
  };
}
