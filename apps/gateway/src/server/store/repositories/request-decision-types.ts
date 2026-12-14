/**
 * What a request's decision sees inside its transaction, and what it returns
 * (`requests.ts`: `decideClaim`, `decideApproval`, `decideOpenSync`).
 */
import type { PolicyLineKey } from '@vaubaan/shared';

import type {
  ApprovalRecord,
  EventRecord,
  Iso,
  MissionLogRecord,
  MissionStatus,
  NewEvent,
  RequestLine,
  RequestRecord,
} from '../types.ts';
import type { RiskEventQuery } from './mission-logs.ts';

/**
 * The fields of the request's mission a decision is checked against, as the store
 * holds them inside the decision's transaction: a rule checked on them and the write
 * that follows see the same row. `status` is the stored one, never `orphaned` (that
 * verdict is derived by the caller, before the transaction).
 */
export interface StoredMissionFacts {
  readonly status: Exclude<MissionStatus, 'orphaned'>;
  readonly expiresAt: Iso | null;
}

/**
 * What the `apply` callback of `decideClaim` sees and may do, all inside the open
 * transaction. The rules (which resolution, which amount, which date) belong to the
 * `RequestService`; this context only makes their effects atomic with the decision.
 */
export interface ClaimDecisionContext {
  /** The claim, still `open` and unexpired at `now`. */
  readonly request: RequestRecord;
  /** The claim's mission as stored, read inside this transaction. */
  readonly mission: StoredMissionFacts;
  /** The mission log; null only when the mission log row was deleted since. */
  readonly missionLog: MissionLogRecord | null;
  readonly now: Iso;
  /** Consumed count per line in the period starting at `periodStart`. */
  counters(periodStart: Iso): ReadonlyMap<PolicyLineKey, number>;
  /**
   * Sets the counter of ONE line to zero in the period; returns what it held (0
   * when there was nothing to give back, or no mission log). No other line is touched.
   */
  resetCounter(periodStart: Iso, line: RequestLine): number;
  /** Gives `amount` actions back on one line; false (nothing written) when fewer were consumed. */
  creditCounter(periodStart: Iso, line: RequestLine, amount: number): boolean;
  /** Moves the mission's expiry; a mission stored `expired` becomes `active` again. */
  setMissionExpiry(expiresAt: Iso): void;
  /** Records an event on the mission log; null when there is no mission log. */
  recordEvent(event: NewEvent): EventRecord | null;
}

export interface RequestDecisionOutcome {
  readonly state: 'granted' | 'refused';
  /** Persisted in `requests.decision_json` (resolution, amounts, dates). Never arguments. */
  readonly decision: Record<string, unknown>;
}

export type RequestDecisionResult<R extends RequestDecisionOutcome> =
  | { readonly status: 'decided'; readonly request: RequestRecord; readonly outcome: R }
  /**
   * Already granted, refused or expired. An overdue open request is expired here:
   * `expired` says this decision is the one that closed it.
   */
  | { readonly status: 'not-open'; readonly request: RequestRecord; readonly expired?: true };

export type ClaimDecisionOutcome = RequestDecisionOutcome;
export type ClaimDecisionResult<R extends ClaimDecisionOutcome> = RequestDecisionResult<R>;

/**
 * What the `apply` callback of `decideApproval` sees and may do, all inside the open
 * transaction (spec §3.5). The rules (grant, refuse, open the gate) belong to the
 * `RequestService`; this context makes their effects atomic with the decision and with
 * the erasure of the sealed arguments.
 */
export interface ApprovalDecisionContext {
  /** The approval request, still `open` and unexpired at `now`. */
  readonly request: RequestRecord;
  /** The request's mission as stored, read inside this transaction. */
  readonly mission: StoredMissionFacts;
  /** The mission log; null only when the mission log row was deleted since. */
  readonly missionLog: MissionLogRecord | null;
  readonly now: Iso;
  /**
   * The approval a grant produces: bound to the request's mission, tool and fingerprint,
   * covering every risk the request lists, single-use, valid until `expiresAt`. A one-call
   * yes (spec §3.3 bis) is also bound to the `holder` of the token that asked.
   */
  createApproval(expiresAt: Iso, holder?: string | null): ApprovalRecord;
  /** Events of the mission log about some risks (empty when there is no mission log). */
  riskEvents(query: RiskEventQuery): EventRecord[];
  /** Records an event on the mission log; null when there is no mission log. */
  recordEvent(event: NewEvent): EventRecord | null;
}
