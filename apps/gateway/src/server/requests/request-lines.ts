/**
 * Pure readings of a request against its mission: its lines, the policy entry of each, the
 * claimed line and its period, and the situations a claim or an approval is decided on.
 */
import {
  parseRiskId,
  policyLineKey,
  type Iso8601,
  type MissionPolicyEntry,
  type PolicyLineKey,
  type RiskId,
} from '@vaubaan/shared';

import {
  budgetMissionOf,
  currentPeriod,
  linePeriods,
  type BudgetMission,
  type CurrentPeriod,
  type MissionState,
} from '../budget';
import type { StoredMissionFacts } from '../store/repositories/requests';
import type { MissionRecord, RequestLine, RequestRecord } from '../store/types';
import type { ApprovalSituation } from './approval';
import type { ClaimSituation } from './claim';
import type { RequestSummary } from './request-shapes';

/**
 * The current period of the right a request is about (a claim's one line), counted from the
 * mission's anchor; the mission's own when the line is not found.
 */
export function claimPeriodOf(
  budget: BudgetMission,
  request: RequestRecord,
  now: Date,
): CurrentPeriod {
  const line = claimLineOf(budget, request);
  const periods = linePeriods(budget.period, budget.policy, now);
  return (
    (line ? periods.get(policyLineKey(line.holdingId, line.riskId)) : undefined) ??
    currentPeriod(budget.period, now)
  );
}

/** When a request stopped being open: its decision, or its expiry when nobody answered. */
export function closedAt(summary: RequestSummary): Iso8601 {
  return summary.decided_at ?? summary.expires_at;
}

export function serviceOf(riskId: RiskId): string | null {
  return parseRiskId(riskId)?.service ?? null;
}

/**
 * The mission a decision is checked against: the status and the expiry the store
 * holds inside the decision's transaction, under the `orphaned` verdict `own()`
 * derived just before it. The derivation reads the creator's authority through
 * asynchronous repositories and cannot run in the synchronous callback, so the verdict
 * stays a read of that instant; the policy (quota, gate) is the one `own()` read too.
 */
export function decidedMissionOf(
  derived: MissionRecord,
  stored: StoredMissionFacts,
): BudgetMission {
  const orphaned = derived.status === 'orphaned' && stored.status === 'active';
  return {
    ...budgetMissionOf(derived),
    status: orphaned ? 'orphaned' : stored.status,
    expires_at: stored.expiresAt,
  };
}

/**
 * The lines a request is about. A row the migration could not attribute to a set
 * (`lines` empty) reads its risks in every set of the mission that accepts them.
 */
export function requestLines(
  mission: Pick<BudgetMission, 'policy'>,
  request: Pick<RequestRecord, 'lines' | 'riskIds'>,
): RequestLine[] {
  if (request.lines.length > 0) return [...request.lines];
  return mission.policy
    .filter((entry) => request.riskIds.includes(entry.risk_id))
    .map((entry) => ({ holdingId: entry.holding_id ?? '', riskId: entry.risk_id }));
}

/** The policy entry of one line; `undefined` once it left the policy. */
export function entryOfLine(
  mission: Pick<BudgetMission, 'policy'>,
  line: RequestLine,
): MissionPolicyEntry | undefined {
  return mission.policy.find(
    (entry) => entry.risk_id === line.riskId && entry.holding_id === line.holdingId,
  );
}

/** The entries of the lines of a request still in the policy, in the request's order. */
export function entriesOfRequest(
  mission: Pick<BudgetMission, 'policy'>,
  request: Pick<RequestRecord, 'lines' | 'riskIds'>,
): MissionPolicyEntry[] {
  return requestLines(mission, request).flatMap((line) => {
    const entry = entryOfLine(mission, line);
    return entry ? [entry] : [];
  });
}

/** The one line a claim is about. */
export function claimLineOf(
  mission: Pick<BudgetMission, 'policy'>,
  request: Pick<RequestRecord, 'lines' | 'riskIds' | 'riskId'>,
): RequestLine | null {
  return requestLines(mission, request).find((line) => line.riskId === request.riskId) ?? null;
}

export function situationOf(
  mission: BudgetMission,
  missionState: MissionState['kind'],
  period: CurrentPeriod,
  request: Pick<RequestRecord, 'riskId' | 'riskIds' | 'lines' | 'expiresAt'>,
  consumed: ReadonlyMap<PolicyLineKey, number>,
  now: Date,
): ClaimSituation {
  const { riskId } = request;
  const line = claimLineOf(mission, request);
  return {
    now,
    mission_state: missionState,
    expires_at: mission.expires_at,
    period_end: period.end,
    risk_id: riskId,
    quota: line ? (entryOfLine(mission, line)?.quota ?? null) : null,
    consumed: line ? (consumed.get(policyLineKey(line.holdingId, line.riskId)) ?? 0) : 0,
    request_expires_at: request.expiresAt,
  };
}

export function approvalSituationOf(
  mission: BudgetMission,
  missionState: MissionState['kind'],
  /** The request with the tool its callers already checked is there. */
  request: Pick<RequestRecord, 'riskIds' | 'expiresAt'> & { readonly tool: string },
  approvalValiditySeconds: number,
  /** The request's lines (`requestLines`). */
  lines: readonly RequestLine[],
): ApprovalSituation {
  return {
    mission_state: missionState,
    risks: lines.map((line) => ({
      risk_id: line.riskId,
      holding_id: line.holdingId,
      gate: entryOfLine(mission, line)?.gate ?? null,
    })),
    tool: request.tool,
    approval_valid_seconds: approvalValiditySeconds,
    request_expires_at: request.expiresAt,
  };
}
