/**
 * Store records ⇄ domain values, for missions and the budget.
 *
 * The store keeps camelCase persistence records (`MissionRecord`, its policy entries
 * with flat `rateLimit` / `rateWindowSeconds`, `MissionLogCounterRecord`,
 * `AccountResourceRecord`); missions, the budget and the pipeline speak
 * `@vaubaan/shared`'s vocabulary (`MissionPolicyEntry` with `rate_limit: { max,
 * window_seconds }`, `Period`, `MissionLogCounter`). This module is the only place that
 * translates between the two, in both directions, so neither side renames anything for
 * the other: the policy entry (`policyEntryOf` / `policyEntryRecordOf`), the period
 * (`periodOf`, `budgetPeriodOf`), the counter (`missionLogCounterOf`) and
 * the staleness of a resource (`isStale`). An account's own shapes are translated by
 * `accounts/mapping.ts`.
 *
 * Naming: the store calls its camelCase policy entry `MissionPolicyEntry`, exactly
 * like the shared domain type; it is aliased here (`…Record`) rather than renamed.
 * Its selection is `MissionAccountRecord`, apart from gateway-core's
 * `MissionAccount`.
 */

import type {
  Iso8601,
  MissionPolicy,
  MissionPolicyEntry,
  MissionStatus,
  Period,
  MissionLogCounter,
} from '@vaubaan/shared';
import type {
  AccountResourceRecord,
  MissionPolicyEntry as MissionPolicyEntryRecord,
  MissionRecord,
  MissionLogCounterRecord,
} from '../store/types.ts';
import type { PeriodSpec } from './period.ts';

/** What the budget needs of a mission: identity, lifecycle, period and policy. */
export interface BudgetMission {
  readonly id: string;
  readonly status: MissionStatus;
  readonly expires_at: Iso8601 | null;
  readonly period: PeriodSpec;
  /** Every line names its holding (`holding_id`). */
  readonly policy: MissionPolicy;
  /**
   * The holdings of the mission, to name one in a refusal when its account has
   * several (risk model §4.7). Absent: no set is named.
   */
  readonly holdings?: readonly BudgetHolding[];
}

/** What the budget knows of one holding: where it is, to name it. */
export interface BudgetHolding {
  readonly id: string;
  readonly account_id: string;
  /** From 1, among the sets of its account. */
  readonly position: number;
}

/** "holding 2" when the holding's account has several; `null` otherwise. */
export function holdingLabelOf(
  sets: readonly BudgetHolding[] | undefined,
  holdingId: string,
): string | null {
  const set = sets?.find((s) => s.id === holdingId);
  if (!set) return null;
  const siblings = (sets ?? []).filter((s) => s.account_id === set.account_id);
  return siblings.length > 1 ? `holding ${set.position}` : null;
}

export function policyEntryOf(record: MissionPolicyEntryRecord): MissionPolicyEntry {
  return {
    holding_id: record.holdingId,
    risk_id: record.riskId,
    quota: record.quota,
    rate_limit: { max: record.rateLimit, window_seconds: record.rateWindowSeconds },
    gate: record.gate,
    period_seconds: record.periodSeconds,
  };
}

/**
 * The period as the pipeline carries it (`MissionContext.mission.period`): a mission has
 * none of its own (each label right has its period), only the anchor its quotas count from.
 */
export function periodOf(): Period {
  return { kind: 'one-off' };
}

/** The anchor the budget computes every line's period from (`linePeriodSpec`). */
export function budgetPeriodOf(record: Pick<MissionRecord, 'periodAnchor'>): PeriodSpec {
  return { anchor_at: record.periodAnchor, length_seconds: null };
}

/** True once the last discovery no longer returned the resource (spec §0 "Resource"). */
export function isStale(record: Pick<AccountResourceRecord, 'staleSince'>): boolean {
  return record.staleSince !== null;
}

export function budgetMissionOf(record: MissionRecord): BudgetMission {
  return {
    id: record.id,
    status: record.status,
    expires_at: record.expiresAt,
    period: budgetPeriodOf(record),
    // The labels the mission picks (batch 3 of the labels refactor): what the engine decides on.
    policy: record.lines.map(policyEntryOf),
    holdings: record.holdings.map((label) => ({
      id: label.id,
      account_id: label.accountId,
      position: label.position,
    })),
  };
}

export function missionLogCounterOf(record: MissionLogCounterRecord): MissionLogCounter {
  return {
    mission_log_id: record.missionLogId,
    holding_id: record.holdingId,
    risk_id: record.riskId,
    period_start: record.periodStart,
    consumed: record.consumed,
  };
}
