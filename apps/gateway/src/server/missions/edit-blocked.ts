/** Whether a creator may still edit a mission (`mission-edits.ts`, `mission-reads.ts`). */
import type { MissionRecord } from '../store/types';

/**
 * The statuses on which a mission is not edited: the ones from which it does not come back
 * by itself (spec §2.3). `status` is the derived one, so the edit is open again as soon as an
 * orphaned mission's authority is back. An EXPIRED mission is edited: its creator may give it
 * a new end.
 */
export function editBlockedBy(
  mission: Pick<MissionRecord, 'status'>,
): 'revoked' | 'orphaned' | null {
  return mission.status === 'revoked' || mission.status === 'orphaned' ? mission.status : null;
}
