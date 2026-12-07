/**
 * Where the pages of one mission open the Record (spec §4.2 "Activity"): the
 * mission's whole Record, and the lines of one key holder, of one agent label,
 * or of the calls that carried none. Pure, so a unit test holds the addresses.
 */
import { ROUTES } from '@/lib/vocabulary';
import { AUDIT_PARAMS, holderParam, type MissionLogHolderRef } from '@/server/audit';

/** What a link narrows the Record of the mission to; nothing: the whole of it. */
export type RecordNarrowing =
  | { readonly holder: MissionLogHolderRef }
  /** `null`: the calls that carried no label. */
  | { readonly agent: string | null };

export function missionRecordHref(missionId: string, narrowing?: RecordNarrowing): string {
  const params = new URLSearchParams({ [AUDIT_PARAMS.mission]: missionId });
  if (narrowing && 'holder' in narrowing) {
    params.set(AUDIT_PARAMS.holder, holderParam(narrowing.holder));
  } else if (narrowing) {
    if (narrowing.agent === null) params.set(AUDIT_PARAMS.unlabelled, '1');
    else params.set(AUDIT_PARAMS.agent, narrowing.agent);
  }
  return `${ROUTES.activityRecord}?${params.toString()}`;
}
