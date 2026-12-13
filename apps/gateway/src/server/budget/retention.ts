/**
 * Retention of the mission log history (spec §6 "Purge by operator-configured
 * retention", §8; product owner's decision of 2026-10-13).
 *
 * A mission log timeline says what the audit says — which tool, when, for whom,
 * under which agent label — and the counters of a past period say how much.
 * Both leave with the audit entries of the same age: `retention_days` is one
 * promise about how long the instance remembers a call.
 *
 * What is removed, per mission log:
 *
 *   events    older than the cutoff, except the ones the budget still reads:
 *             an event of `PERIOD_STATE_EVENT_KINDS` written since the start of
 *             the earliest current period of the mission's rights is kept whatever
 *             its age (the credits a granted claim gave back stay accounted for).
 *   counters  of a period that is over and ended before the cutoff. The
 *             counters of a right's current period are never touched: they are
 *             the budget.
 *
 * Each right has its own period, counted from the mission's anchor, which never
 * ends: only the rights' periods say what is still read. Computed here, on read,
 * like everywhere else (`currentPeriod`).
 */
import type { MissionLogEventKind } from '@vaubaan/shared';

import { toIso, type Clock } from '../store/clock.ts';
import type { MissionsRepo, MissionLogsRepo } from '../store/index.ts';
import { CREDIT_EVENT_KINDS } from './consistency.ts';
import { budgetPeriodOf } from './mapping.ts';
import { currentPeriod } from './period.ts';
import { MS_PER_DAY } from '@vaubaan/shared/time';

const MS_PER_SECOND = 1000;

/**
 * The events a decision or the counters' check reads back from the start of the
 * current period: they are state, not history, until the period is over.
 */
export const PERIOD_STATE_EVENT_KINDS: readonly MissionLogEventKind[] = [...CREDIT_EVENT_KINDS];

export interface MissionLogPurge {
  readonly events: number;
  readonly counters: number;
}

export interface MissionLogRetentionDeps {
  readonly missionLogs: Pick<MissionLogsRepo, 'withHistoryBefore' | 'purgeHistory'>;
  readonly missions: Pick<MissionsRepo, 'getById'>;
  readonly clock: Clock;
}

export class MissionLogRetention {
  constructor(private readonly deps: MissionLogRetentionDeps) {}

  /** Removes what is older than `retentionDays`; idempotent and bounded by its cutoff. */
  async purge(retentionDays: number): Promise<MissionLogPurge> {
    if (!Number.isInteger(retentionDays) || retentionDays < 1) {
      throw new RangeError('retention must be a positive number of days');
    }
    const now = this.deps.clock.now();
    const cutoffMs = now.getTime() - retentionDays * MS_PER_DAY;
    const cutoff = toIso(new Date(cutoffMs));
    let events = 0;
    let counters = 0;
    for (const missionLog of await this.deps.missionLogs.withHistoryBefore(cutoff)) {
      const { id: missionLogId, missionId } = missionLog;
      const mission = await this.deps.missions.getById(missionId);
      if (!mission) continue;
      const anchor = budgetPeriodOf(mission).anchor_at;
      // Each label right restarts with its own period: what any line still counts is kept.
      // The mission's own period is its anchor and never ends: it says nothing about that.
      const periods = mission.lines.map((line) => ({
        length: line.periodSeconds,
        period: currentPeriod({ anchor_at: anchor, length_seconds: line.periodSeconds }, now),
      }));
      const keepSince = periods.reduce((min, p) => earliest(min, p.period.start), toIso(now));
      // A past period ended at `start + length`: it is older than the cutoff when its start
      // is older than `cutoff - length`. Never a current one.
      const countersBefore = periods.reduce(
        (min, p) =>
          earliest(
            min,
            earliest(p.period.start, toIso(new Date(cutoffMs - p.length * MS_PER_SECOND))),
          ),
        cutoff,
      );
      const removed = await this.deps.missionLogs.purgeHistory(missionLogId, {
        eventsBefore: cutoff,
        keep: { kinds: PERIOD_STATE_EVENT_KINDS, since: keepSince },
        countersBefore,
      });
      events += removed.events;
      counters += removed.counters;
    }
    return { events, counters };
  }
}

function earliest(a: string, b: string): string {
  return a < b ? a : b;
}
