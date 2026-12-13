/**
 * A label's rights in the labels migration: one mission's lines summed, the most permissive
 * across missions, and whether a right allows at least what a line allowed. Pure.
 */
import type { OldLine, OldMission } from './types.ts';

/** The period a one-off mission's quota gets: it restarts every day. */
export const ONE_OFF_PERIOD_SECONDS = 86_400;

export interface Rights {
  gate: 'auto' | 'approval';
  quota: number;
  periodSeconds: number;
  rateLimit: number;
  rateWindowSeconds: number;
}

export function periodOf(mission: OldMission): number {
  return mission.periodSeconds ?? ONE_OFF_PERIOD_SECONDS;
}

/** One mission's lines on a label, per action: its holdings' quotas and rates summed. */
export function missionRights(lines: readonly OldLine[], mission: OldMission): Map<string, Rights> {
  const out = new Map<string, Rights>();
  for (const line of lines) {
    const had = out.get(line.riskId);
    out.set(line.riskId, {
      gate: had?.gate === 'auto' || line.gate === 'auto' ? 'auto' : 'approval',
      quota: (had?.quota ?? 0) + line.quota,
      periodSeconds: periodOf(mission),
      rateLimit: (had?.rateLimit ?? 0) + line.rateLimit,
      rateWindowSeconds: Math.min(had?.rateWindowSeconds ?? Infinity, line.rateWindowSeconds),
    });
  }
  return out;
}

export function mostPermissive(a: Rights | undefined, b: Rights): Rights {
  if (a === undefined) return { ...b };
  return {
    gate: a.gate === 'auto' || b.gate === 'auto' ? 'auto' : 'approval',
    quota: Math.max(a.quota, b.quota),
    periodSeconds: Math.min(a.periodSeconds, b.periodSeconds),
    rateLimit: Math.max(a.rateLimit, b.rateLimit),
    rateWindowSeconds: Math.min(a.rateWindowSeconds, b.rateWindowSeconds),
  };
}

/** Whether `wide` allows at least what `line` allowed, in a mission of that period. */
export function covers(wide: Rights | undefined, line: OldLine, mission: OldMission): boolean {
  if (wide === undefined) return false;
  return (
    (line.gate === 'approval' || wide.gate === 'auto') &&
    wide.quota >= line.quota &&
    wide.periodSeconds <= periodOf(mission) &&
    wide.rateLimit >= line.rateLimit &&
    wide.rateWindowSeconds <= line.rateWindowSeconds
  );
}
