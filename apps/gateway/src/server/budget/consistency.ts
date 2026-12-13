/**
 * Structural check: the mission log counters agree with the audit (spec §3.3 "the two
 * must agree; a structural test checks it", §10 "mission log counters agree with the
 * audit"). Per `(mission, holding, risk, period)` (risk model §4.7: a call charged
 * on several sets counts once in each):
 *
 *   SUM(mission_log_counters.consumed) + credits given back by granted claims
 *     == COUNT(audit WHERE decision = 'allowed' AND risk touched)
 *
 * A granted claim (`reset` / quota `extension`, handbook requests) lowers the counters
 * without touching the audit; its mission log event records, per risk, how many actions it
 * gave back (`details.credits` for the period `details.period_start`), and the check
 * adds them back. Details are read through `parseEventDetails`: an event whose stored
 * details do not have the shape of its kind gives back nothing.
 *
 * Reusable: the integration suite asserts an empty `mismatches`; an operator
 * diagnostic may run it on a live store.
 */

import {
  lineKeyOf,
  parseEventDetails,
  policyLineKey,
  type PolicyLineKey,
  type RiskId,
  type MissionLogEventKind,
} from '@vaubaan/shared';
import type { AuditRepo, EventRecord, MissionLogsRepo } from '../store/index.ts';
import { missionLogCounterOf, type BudgetMission } from './mapping.ts';
import { consumedOfLines } from './mission-state.ts';
import { currentPeriod, linePeriods, type CurrentPeriod } from './period.ts';

/** Upper bound of a one-off period's audit range: the period never ends. */
const OPEN_ENDED_UNTIL = '9999-12-31T23:59:59.999Z';

export interface CounterAuditLine {
  readonly holding_id: string;
  readonly risk_id: RiskId;
  /** Sum of the mission log counters of the period. */
  readonly counted: number;
  /** Actions given back by granted claims in the period. */
  readonly credited: number;
  readonly audited: number;
}

export type CounterAuditMismatch = CounterAuditLine;

/** Mission log event kinds that may carry `details.credits` (a granted claim). */
export const CREDIT_EVENT_KINDS = [
  'reset',
  'extension',
] as const satisfies readonly MissionLogEventKind[];

export interface CounterAuditReport {
  readonly mission_id: string;
  readonly period: CurrentPeriod;
  /** One line per accepted line of the policy (a risk in a holding). */
  readonly risks: readonly CounterAuditLine[];
  readonly mismatches: readonly CounterAuditMismatch[];
}

export interface ConsistencyDeps {
  readonly missionLogs: Pick<MissionLogsRepo, 'getByMission' | 'counters' | 'listEvents'>;
  readonly audit: Pick<AuditRepo, 'countAllowedTouches'>;
}

export async function countersAgreeWithAudit(
  deps: ConsistencyDeps,
  mission: BudgetMission,
  now: Date,
): Promise<CounterAuditReport> {
  const period = currentPeriod(mission.period, now);
  const periods = linePeriods(mission.period, mission.policy, now);
  const startOf = (key: PolicyLineKey): string => periods.get(key)?.start ?? period.start;
  const earliestStart = [...periods.values()].reduce(
    (min, p) => (p.start < min ? p.start : min),
    period.start,
  );
  const missionLog = await deps.missionLogs.getByMission(mission.id);
  const counters = missionLog ? await deps.missionLogs.counters(missionLog.id) : [];
  const counted = consumedOfLines(counters.map(missionLogCounterOf), periods, period.start);
  const credited = missionLog
    ? creditsOf(
        await deps.missionLogs.listEvents(missionLog.id, {
          since: earliestStart,
          kinds: CREDIT_EVENT_KINDS,
          limit: Number.MAX_SAFE_INTEGER,
        }),
        startOf,
      )
    : new Map<PolicyLineKey, number>();
  const risks = await Promise.all(
    mission.policy.map(async (entry) => {
      const linePeriod = periods.get(lineKeyOf(entry)) ?? period;
      return {
        holding_id: entry.holding_id ?? '',
        risk_id: entry.risk_id,
        counted: counted.get(lineKeyOf(entry)) ?? 0,
        credited: credited.get(lineKeyOf(entry)) ?? 0,
        audited: await deps.audit.countAllowedTouches(
          mission.id,
          entry.holding_id ?? '',
          entry.risk_id,
          linePeriod.start,
          linePeriod.end ?? OPEN_ENDED_UNTIL,
        ),
      };
    }),
  );
  return {
    mission_id: mission.id,
    period,
    risks,
    mismatches: risks.filter((r) => r.counted + r.credited !== r.audited),
  };
}

/**
 * Sums `details.credits` of the credit events that concern each line's period: the
 * credits of an event are in the set the event names (a claim is about one line).
 */
function creditsOf(
  events: readonly EventRecord[],
  startOf: (key: PolicyLineKey) => string,
): Map<PolicyLineKey, number> {
  const total = new Map<PolicyLineKey, number>();
  for (const event of events) {
    const parsed = parseEventDetails(event.kind, event.details);
    if (!parsed || !('credits' in parsed.details) || event.holdingId === null) continue;
    for (const [riskId, amount] of Object.entries(parsed.details.credits)) {
      const key = policyLineKey(event.holdingId, riskId);
      if (parsed.details.period_start !== startOf(key)) continue;
      total.set(key, (total.get(key) ?? 0) + amount);
    }
  }
  return total;
}
