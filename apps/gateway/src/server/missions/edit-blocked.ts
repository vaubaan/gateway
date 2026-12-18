/** Whether a mission may still be edited (`mission-edits.ts`, `mission-reads.ts`). */
import type { MissionRecord } from '../store/types';

/**
 * The status on which a mission is not edited: the one it never comes back from (spec
 * §2.3). An EXPIRED mission is edited: a user who reaches it may give it a new end.
 */
export function editBlockedBy(mission: Pick<MissionRecord, 'status'>): 'revoked' | null {
  return mission.status === 'revoked' ? 'revoked' : null;
}
