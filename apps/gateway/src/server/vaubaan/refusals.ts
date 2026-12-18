/**
 * The refusals of the acts on missions (`acts.ts`): each code an act answers with, and the
 * sentence and hint an agent reads for it. Split from `acts.ts`, which decides when to refuse.
 */
import type { LimitReachedResult, MissionChanges, PreviewIssue } from '../missions';
import type { MissionStateName, OrphanView, PreviewView } from './views';

/**
 * Every code an act refuses with. `acts.test.ts` holds this list to the table
 * of the handbook, so a code added here is documented or the build fails.
 */
export const VAUBAAN_REFUSAL_CODES = [
  'invalid-arguments',
  'draft-refused',
  'vaubaan-account-not-allowed',
  'outlives-calling-mission',
  'self-not-allowed',
  'teammate-key-not-allowed',
  'mission-not-found',
  'mission-inactive',
  'mission-not-issued-here',
  'mission-changed-meanwhile',
  'unknown-service',
  'unknown-account',
  'instance-limit-reached',
  'administrator-only',
  'plugin-refused',
] as const;
export type VaubaanRefusalCode = (typeof VAUBAAN_REFUSAL_CODES)[number];

/** An act's "no", in the shape of the execution door's refusals: a code, a sentence, what to do. */
export interface ActRefusal {
  readonly code: VaubaanRefusalCode;
  readonly message: string;
  readonly hint: string;
  readonly [field: string]: unknown;
}

/**
 * The instance's ceiling of active missions refuses the issuance, or a new end
 * that would revive an ended mission (spec §4.3 bis).
 */
export function instanceLimitRefusal(
  message: string,
  limit: LimitReachedResult['limit'],
  outcome: 'issued' | 'changed' = 'issued',
): ActRefusal {
  return {
    code: 'instance-limit-reached',
    message: `${message} Nothing was ${outcome}.`,
    hint: 'The draft is fine: the gateway holds as many active missions as its operator allows. Ask the user to revoke a mission they no longer need, or the operator of the gateway to raise the ceiling, then issue again.',
    count: limit.count,
    ceiling: limit.limit,
  };
}

/** The refusal of a draft: its preview, whose issues say what to fix. */
export function draftRefusal(preview: PreviewView): ActRefusal {
  return {
    code: 'draft-refused',
    message: 'The draft cannot be issued as written. Nothing was issued.',
    hint: 'Fix every entry of `issues` (an account the user may not issue on, a label the account does not have), then call `vaubaan__preview_mission` until it answers `ok: true`.',
    issues: preview.issues,
    preview,
  };
}

/** A draft naming a Vaubaan account: refused whole, whatever else it says. */
export function vaubaanAccountRefusal(
  accountIds: readonly string[],
  outcome: 'issued' | 'changed' = 'issued',
): ActRefusal {
  return {
    code: 'vaubaan-account-not-allowed',
    message: `A mission issued or edited by a mission never carries a Vaubaan account. Nothing was ${outcome}.`,
    hint: 'Remove the Vaubaan account from the draft: the mission you prepare works on the services, not on missions. Only the user gives a mission a Vaubaan account, in the web interface.',
    account_ids: accountIds,
  };
}

/**
 * A mission issued through a mission never outlives it, at issuance nor by an edit: a stolen
 * key cannot mint missions that keep working once its own end is reached.
 */
export function outlivesCallerRefusal(
  callerId: string,
  callerEnd: string,
  outcome: 'issued' | 'changed' = 'issued',
): ActRefusal {
  return {
    code: 'outlives-calling-mission',
    message: `A mission issued by mission "${callerId}" ends at ${callerEnd} at the latest, when it does. Nothing was ${outcome}.`,
    hint: `Set \`expires_at\` to ${callerEnd} or earlier. A mission that must last longer is ${outcome === 'issued' ? 'issued' : 'changed'} by the user, in the web interface.`,
    mission_id: callerId,
    expires_at: callerEnd,
  };
}

/** What an act does to a mission, as its refusals word it. */
export type MissionVerb = 'renamed' | 'edited' | 'rotated' | 'revoked';

/** The calling mission named itself. */
export function selfRefusal(missionId: string, act: MissionVerb): ActRefusal {
  return {
    code: 'self-not-allowed',
    message: `Mission "${missionId}" is the mission making this call: it is never ${act} through its own key.`,
    hint: 'The user renames, edits, rotates or revokes this mission in the web interface, on the mission’s page.',
    mission_id: missionId,
  };
}

/** The mission moved between the read of its revision and the write: nothing was written. */
export function changedMeanwhile(missionId: string): ActRefusal {
  return {
    code: 'mission-changed-meanwhile',
    message: `Mission "${missionId}" changed while this call ran. Nothing was changed.`,
    hint: 'Read it again with `vaubaan__list_my_missions` and `mission_id` (its `draft`), apply your change to it, and call again.',
    mission_id: missionId,
  };
}

/** The refusal of an edit the mission service judged: its issues, what it would move. */
export function editRefusal(
  missionId: string,
  issues: readonly PreviewIssue[],
  changes: MissionChanges,
): ActRefusal {
  return {
    code: 'draft-refused',
    message: 'The edit cannot be applied as written. Nothing was changed.',
    hint: 'Fix every entry of `issues`, then call `vaubaan__preview_mission` with `mission_id` until it answers `ok: true`.',
    mission_id: missionId,
    issues,
    changes,
  };
}

/** What the mission service could not read as an edit (the schema read it first: rare). */
export function invalidEdit(problems: readonly string[]): ActRefusal {
  return {
    code: 'invalid-arguments',
    message: 'The draft is not an edit of the mission. Nothing was changed.',
    hint: 'Fix every entry of `issues`, as the tool’s input schema in `tools/list` describes it.',
    issues: problems.map((message) => ({ path: '', message })),
  };
}

const NOT_FOUND_HINT =
  'Call `vaubaan__list_my_missions` for the ids of the user’s missions. A mission of another user reads the same as one that does not exist, and so does, for a tool that changes a mission, one the user is only a member of (`role: member`): its creator alone changes it.';

export function missionNotFound(missionId: string): ActRefusal {
  return {
    code: 'mission-not-found',
    message: `No mission "${missionId}" among the user’s missions.`,
    hint: NOT_FOUND_HINT,
    mission_id: missionId,
  };
}

export function notIssuedHere(missionId: string, act: MissionVerb): ActRefusal {
  return {
    code: 'mission-not-issued-here',
    message: `Mission "${missionId}" was not prepared by the mission making this call; ${act === 'rotated' ? 'its token is not rotated' : `it is not ${act}`} here.`,
    hint: 'You rename, edit, rotate and revoke only the missions this mission prepared (`issued_via.this_mission` in `vaubaan__list_my_missions`). A user who reaches this mission changes it in the web interface, on the mission’s page. You may still issue a new mission.',
    mission_id: missionId,
  };
}

export function inactive(
  missionId: string,
  state: MissionStateName,
  orphan: OrphanView | null,
  verb: 'renamed' | 'edited' | 'rotated',
): ActRefusal {
  const why: Readonly<Record<MissionStateName, string>> = {
    active: 'is active',
    revoked: 'was revoked',
    expired: 'has expired',
    orphaned: 'is orphaned: the authority it was issued under is gone',
  };
  return {
    code: 'mission-inactive',
    message: `Mission "${missionId}" ${why[state]}; ${verb === 'rotated' ? 'its token is not rotated' : `it is not ${verb}`}.`,
    hint:
      state === 'orphaned'
        ? 'The mission serves calls again, with the same token, when the authority returns (a user of the account adds its creator back, in the interface): you cannot restore it here. To close it for good use `vaubaan__revoke_mission`; to work now, issue a new mission within what `vaubaan__list_my_accounts` shows.'
        : 'Issue a new mission with `vaubaan__issue_mission`.',
    mission_id: missionId,
    state,
    ...(orphan ? { orphan } : {}),
  };
}
