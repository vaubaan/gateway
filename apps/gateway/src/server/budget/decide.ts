/**
 * The budget decision — pure.
 *
 * Spec §3.2 (unit, quota, one budget per mission), §3.3 (mission log and
 * remaining budget), §3.5 (gate: whole-call refusal, approval consumed on replay, "the
 * gate does not replace the budget"), §6 ("authoritative, atomic counting"). Plan §3.5.
 *
 * `decide()` reads everything it needs from its input and returns what must happen:
 * either an allow with the counters to increment and the approvals to consume, or a
 * refusal naming its code and the risk that caused it. It performs no IO; the
 * `MissionLogService` runs it inside the store's `BEGIN IMMEDIATE` transaction and applies
 * the result. The two conditions are checked in order across every touched risk (risk
 * model §8; the plugin's rate ceiling is judged before, outside the rights: §4bis):
 *
 *   1. limit    — any risk whose counter reached its limit: `limit-reached`;
 *   2. gate     — any risk gated `approval` without a matching approval:
 *                 `approval-required`, naming EVERY gated risk of the call, so that one
 *                 request covers the call.
 *
 * Condition-major order means a human is never asked to approve an action the counter
 * would refuse anyway. A refusal on one risk refuses the whole call (§3.5): nothing is
 * decremented, no approval is consumed.
 */

import {
  policyLineKey,
  type MissionPolicy,
  type MissionPolicyEntry,
  type PolicyLineKey,
  type RiskId,
} from '@vaubaan/shared';
import { BudgetInvariantError } from './errors.ts';
import type { CurrentPeriod } from './period.ts';

export interface DecideInput {
  readonly policy: MissionPolicy;
  /** Risks the call touches (the risk stage guarantees they are accepted). */
  readonly risks_touched: readonly RiskId[];
  /** Consumed actions per touched risk in the current period (0 when absent). */
  readonly counters: ReadonlyMap<RiskId, number>;
  readonly period: CurrentPeriod;
  /** The current period of each touched risk whose right has its own; absent: `period`. */
  readonly periods?: ReadonlyMap<RiskId, CurrentPeriod>;
  /** Canonical fingerprint of the call's arguments (`fingerprintArguments`). */
  readonly fingerprint: string;
  /** Approval id available for this call, per gated risk it covers (looked up by the
   *  caller inside the transaction; consumed only when the call is allowed). One
   *  approval may cover several risks: the same id then stands under each. */
  readonly approvals?: ReadonlyMap<RiskId, string>;
}

export interface ApprovalToConsume {
  readonly risk_id: RiskId;
  readonly approval_id: string;
}

export interface Allow {
  readonly kind: 'allow';
  /** Distinct risks whose counter gains one action, in call order. */
  readonly decrements: readonly RiskId[];
  /** Remaining quota per touched risk after the decrement. */
  readonly remaining: Readonly<Record<RiskId, number>>;
  readonly approvals_to_consume: readonly ApprovalToConsume[];
}

export type BudgetRefusalCode = 'limit-reached' | 'approval-required';

export type Refuse =
  | {
      readonly kind: 'refuse';
      readonly code: 'limit-reached';
      readonly risk_id: RiskId;
      readonly details: {
        readonly quota: number;
        readonly consumed: number;
        readonly period_end: string | null;
      };
    }
  | {
      readonly kind: 'refuse';
      readonly code: 'approval-required';
      /** The first gated risk of the call no approval covers. */
      readonly risk_id: RiskId;
      readonly details: {
        readonly fingerprint: string;
        /**
         * Every risk of the call whose gate asks the creator now, in call order — the
         * ones an approval already covers included: the request dropped for this
         * refusal covers the call, not the missing part of it.
         */
        readonly gated_risks: readonly RiskId[];
      };
    };

export type BudgetOutcome = Allow | Refuse;

/** Distinct risks in first-seen order: one action per distinct risk per call. */
export function distinctRisks(risks: readonly RiskId[]): RiskId[] {
  return [...new Set(risks)];
}

function entryOf(policy: MissionPolicy, riskId: RiskId): MissionPolicyEntry {
  const entry = policy.find((e) => e.risk_id === riskId);
  if (!entry) {
    throw new BudgetInvariantError(
      `risk '${riskId}' is touched but absent from the mission policy; the risk stage must refuse it first`,
    );
  }
  return entry;
}

function exhaustedRefusal(
  entry: MissionPolicyEntry,
  consumed: number,
  period: CurrentPeriod,
): Refuse {
  return {
    kind: 'refuse',
    code: 'limit-reached',
    risk_id: entry.risk_id,
    details: { quota: entry.quota, consumed, period_end: period.end },
  };
}

export function decide(input: DecideInput): BudgetOutcome {
  const risks = distinctRisks(input.risks_touched);
  const entries = risks.map((riskId) => entryOf(input.policy, riskId));
  const approvals = input.approvals ?? new Map<RiskId, string>();

  for (const entry of entries) {
    const consumed = input.counters.get(entry.risk_id) ?? 0;
    if (consumed >= entry.quota) {
      return exhaustedRefusal(entry, consumed, input.periods?.get(entry.risk_id) ?? input.period);
    }
  }

  const gated = entries.filter((entry) => entry.gate === 'approval').map((entry) => entry.risk_id);
  const uncovered = gated.find((riskId) => !approvals.has(riskId));
  if (uncovered !== undefined) {
    return {
      kind: 'refuse',
      code: 'approval-required',
      risk_id: uncovered,
      details: { fingerprint: input.fingerprint, gated_risks: gated },
    };
  }
  const approvalsToConsume: ApprovalToConsume[] = gated.map((riskId) => ({
    risk_id: riskId,
    // `uncovered` is undefined: every gated risk has an approval.
    approval_id: approvals.get(riskId)!,
  }));

  const remaining: Record<RiskId, number> = {};
  for (const entry of entries) {
    remaining[entry.risk_id] = entry.quota - (input.counters.get(entry.risk_id) ?? 0) - 1;
  }
  return { kind: 'allow', decrements: risks, remaining, approvals_to_consume: approvalsToConsume };
}

// ─────────────────────────────────────────────────────────────────────────────
// Several holdings (risk model §4.7)
// ─────────────────────────────────────────────────────────────────────────────

/** One line of the policy a call is charged on: a risk in one holding. */
export interface BudgetLine {
  readonly holding_id: string;
  readonly risk_id: RiskId;
}

/** The decision of one candidate set: `decide()` over that set's lines. */
export interface SetDecision {
  readonly holding_id: string;
  readonly outcome: BudgetOutcome;
}

export interface AllowAcrossSets {
  readonly kind: 'allow';
  /** Every (set, touched risk) line whose counter gains one action. */
  readonly decrements: readonly BudgetLine[];
  /** Remaining quota per touched line after the decrement. */
  readonly remaining: Readonly<Record<PolicyLineKey, number>>;
  /** Approvals consumed, each once whatever the number of sets it stood under. */
  readonly approvals_to_consume: readonly ApprovalToConsume[];
}

/** A refusal of one set, with the set that caused it; an approval names every gated line. */
export type RefuseAcrossSets = Refuse & {
  readonly holding_id: string;
  /** For `approval-required`: the gated line of each set whose gate asks now. */
  readonly gated_lines: readonly BudgetLine[];
};

export type BudgetOutcomeAcrossSets = AllowAcrossSets | RefuseAcrossSets;

const REFUSAL_ORDER: readonly BudgetRefusalCode[] = ['limit-reached', 'approval-required'];

/**
 * The call's outcome from the decision of each candidate set (risk model §4.7): each
 * set's limit is checked and charged, and the most restrictive gate applies. The order
 * stays condition-major across the sets: a limit reached in any set comes before an
 * approval, so a human is never asked to approve what another set's counter refuses. An approval request covers the
 * call: every gated risk of every set. Pure.
 */
export function combineSetDecisions(decisions: readonly SetDecision[]): BudgetOutcomeAcrossSets {
  if (decisions.length === 0) {
    throw new BudgetInvariantError('a call is charged on at least one holding');
  }
  const gatedLines: BudgetLine[] = [];
  for (const { holding_id, outcome } of decisions) {
    const gated =
      outcome.kind === 'allow'
        ? outcome.approvals_to_consume.map((a) => a.risk_id)
        : outcome.code === 'approval-required'
          ? outcome.details.gated_risks
          : [];
    for (const risk_id of gated) gatedLines.push({ holding_id, risk_id });
  }
  for (const code of REFUSAL_ORDER) {
    const refused = decisions.find(
      (d): d is SetDecision & { readonly outcome: Refuse } =>
        d.outcome.kind === 'refuse' && d.outcome.code === code,
    );
    if (!refused) continue;
    const { outcome } = refused;
    if (outcome.code === 'approval-required') {
      return {
        ...outcome,
        details: {
          ...outcome.details,
          gated_risks: distinctRisks(gatedLines.map((line) => line.risk_id)),
        },
        holding_id: refused.holding_id,
        gated_lines: gatedLines,
      };
    }
    return { ...outcome, holding_id: refused.holding_id, gated_lines: [] };
  }
  const decrements: BudgetLine[] = [];
  const remaining: Record<PolicyLineKey, number> = {};
  const approvals = new Map<string, ApprovalToConsume>();
  for (const { holding_id, outcome } of decisions) {
    if (outcome.kind !== 'allow') continue;
    for (const risk_id of outcome.decrements) decrements.push({ holding_id, risk_id });
    for (const [risk_id, left] of Object.entries(outcome.remaining)) {
      remaining[policyLineKey(holding_id, risk_id)] = left;
    }
    for (const approval of outcome.approvals_to_consume) {
      if (!approvals.has(approval.approval_id)) approvals.set(approval.approval_id, approval);
    }
  }
  return {
    kind: 'allow',
    decrements,
    remaining,
    approvals_to_consume: [...approvals.values()],
  };
}
