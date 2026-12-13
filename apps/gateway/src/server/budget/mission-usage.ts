/**
 * "Load the mission log's counters, derive the state" — the one implementation.
 *
 * The Missions pages, the request page and `MissionLogService.stateOf` all need the same
 * read: the mission log if it exists, its counters, the state that follows (spec
 * §2.3, §3.3). It is written here once. Each line counts in its own current period (a
 * label right restarts with its own), so every counter the mission log keeps is read: the
 * retention job drops those of past periods.
 *
 * `MissionLogService.usageOf` / `stateOf` are this function over the service's own
 * repository; a module built before the service exists takes
 * `missionUsageReader(store.missionLogs)`, which is the same function over the same store.
 */

import type { PolicyLineKey } from '@vaubaan/shared';
import type { MissionLogsRepo } from '../store/index.ts';
import { missionLogCounterOf, type BudgetMission } from './mapping.ts';
import { consumedOfLines, deriveMissionState, type MissionState } from './mission-state.ts';
import { currentPeriod, linePeriods, type CurrentPeriod } from './period.ts';

export interface MissionUsage {
  /** `null` until the first call gives the mission its mission log. */
  readonly mission_log_id: string | null;
  readonly period: CurrentPeriod;
  /** The current period of each line of the policy. */
  readonly periods: ReadonlyMap<PolicyLineKey, CurrentPeriod>;
  /** Actions consumed per line (set, risk) in its period; a line never touched is absent. */
  readonly consumed: ReadonlyMap<PolicyLineKey, number>;
  readonly state: MissionState;
}

export type MissionUsageLogs = Pick<MissionLogsRepo, 'getByMission' | 'counters'>;

/** What a consumer of the read depends on; `MissionLogService` satisfies it. */
export interface MissionUsageReader {
  stateOf(mission: BudgetMission, now: Date): Promise<MissionState>;
  usageOf(mission: BudgetMission, now: Date): Promise<MissionUsage>;
}

export async function readMissionUsage(
  missionLogs: MissionUsageLogs,
  mission: BudgetMission,
  now: Date,
): Promise<MissionUsage> {
  const period = currentPeriod(mission.period, now);
  const periods = linePeriods(mission.period, mission.policy, now);
  const missionLog = await missionLogs.getByMission(mission.id);
  // Only the counters of the current periods: one read per distinct period start among the
  // rights, never the whole history of an old mission.
  const starts = [...new Set([...periods.values()].map((p) => p.start))].sort();
  const records = missionLog
    ? (await Promise.all(starts.map((start) => missionLogs.counters(missionLog.id, start)))).flat()
    : [];
  const counters = records.map(missionLogCounterOf);
  return {
    mission_log_id: missionLog?.id ?? null,
    period,
    periods,
    consumed: consumedOfLines(counters, periods, period.start),
    state: deriveMissionState(mission, counters, now),
  };
}

/** The read over a mission logs repository, for a module wired before the `MissionLogService`. */
export function missionUsageReader(missionLogs: MissionUsageLogs): MissionUsageReader {
  return {
    usageOf: (mission, now) => readMissionUsage(missionLogs, mission, now),
    stateOf: async (mission, now) => (await readMissionUsage(missionLogs, mission, now)).state,
  };
}
