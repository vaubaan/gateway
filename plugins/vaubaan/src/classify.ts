/**
 * Classifier of the `vaubaan` service: `(tool, args) → slices`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §7.
 * Handbook : docs/handbook/services/vaubaan.md.
 *
 * Pure: no IO, no clock. The account carries no resource, so no call names
 * one; every slice is placed on the plugin's own data model:
 *
 *   list_my_accounts    vaubaan.account[*].R
 *   preview_mission        vaubaan.account[*].R          (reads the accounts and labels, writes nothing)
 *                          + vaubaan.mission[<id>].R      with `mission_id`: the preview of an edit
 *   get_catalog            vaubaan.catalog[<service>].R
 *   list_my_missions       vaubaan.mission[<id> | *].R
 *   issue_mission          vaubaan.mission[*].issue.W
 *   rename_mission         vaubaan.mission[<id>].rename.W
 *   edit_mission           vaubaan.mission[<id>].edit.W
 *   rotate_mission_token   vaubaan.mission[<id>].token.W
 *   revoke_mission         vaubaan.mission[<id>].revoke.W
 *   upload_plugin          vaubaan.plugin[*].upload.W
 *   plugin_status          vaubaan.plugin[*].R
 *
 * The arguments are refused here only where the slice needs them (an undeclared
 * argument, a missing or malformed id); the host reads every argument again with
 * its own schemas before anything is done.
 */

import {
  ANY_IDENT,
  declaredArgumentsOf,
  identSegment,
  undeclaredArgumentDenial,
  type ClassifyOutcome,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { actOf, SERVICE_ID } from './identity.ts';
import { vaubaanTools } from './tools.ts';

/** The longest id the host accepts (`mission_id`, `service`, `account_id`). */
export const MAX_ID_LENGTH = 300;

const DECLARED_ARGUMENTS = declaredArgumentsOf(vaubaanTools);

export const MALFORMED_MISSION_ID = 'mission_id: expected the id of one of the user’s missions.';
export const MALFORMED_SERVICE = 'service: expected a service id, e.g. `github`.';

/** The value as an id: a non-empty string of at most `MAX_ID_LENGTH` characters, or `null`. */
export function idOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH
    ? value
    : null;
}

/** The verb leaf of each act that changes one named mission. */
const VERB_LEAF = {
  renameMission: 'rename',
  editMission: 'edit',
  rotateMissionToken: 'token',
  revokeMission: 'revoke',
} as const;

function slice(path: readonly SliceSegment[], action: 'R' | 'W'): Slice {
  return { service: SERVICE_ID, path, action };
}

const name = (value: string): SliceSegment => ({ kind: 'name', value });

export function classifyVaubaan(
  tool: string,
  args: Readonly<Record<string, unknown>>,
): ClassifyOutcome {
  const act = actOf(tool);
  if (act === null) return { denied: `unknown tool '${tool}'` };
  const undeclared = undeclaredArgumentDenial(DECLARED_ARGUMENTS, tool, args);
  if (undeclared !== null) return { denied: undeclared };

  switch (act) {
    case 'listMyAccounts':
      return { slices: [slice([name('account'), ANY_IDENT], 'R')] };
    case 'previewMission': {
      const authority = slice([name('account'), ANY_IDENT], 'R');
      if (args.mission_id === undefined) return { slices: [authority] };
      const id = idOf(args.mission_id);
      if (id === null) return { denied: MALFORMED_MISSION_ID };
      return { slices: [authority, slice([name('mission'), identSegment(id)], 'R')] };
    }
    case 'getCatalog': {
      const service = idOf(args.service);
      if (service === null) return { denied: MALFORMED_SERVICE };
      return { slices: [slice([name('catalog'), identSegment(service)], 'R')] };
    }
    case 'listMyMissions': {
      if (args.mission_id === undefined) {
        return { slices: [slice([name('mission'), ANY_IDENT], 'R')] };
      }
      const id = idOf(args.mission_id);
      if (id === null) return { denied: MALFORMED_MISSION_ID };
      return { slices: [slice([name('mission'), identSegment(id)], 'R')] };
    }
    case 'uploadPlugin':
      return { slices: [slice([name('plugin'), ANY_IDENT, name('upload')], 'W')] };
    case 'pluginStatus':
      return { slices: [slice([name('plugin'), ANY_IDENT], 'R')] };
    case 'issueMission':
      return { slices: [slice([name('mission'), ANY_IDENT, name('issue')], 'W')] };
    case 'renameMission':
    case 'editMission':
    case 'rotateMissionToken':
    case 'revokeMission': {
      const id = idOf(args.mission_id);
      if (id === null) return { denied: MALFORMED_MISSION_ID };
      return { slices: [slice([name('mission'), identSegment(id), name(VERB_LEAF[act])], 'W')] };
    }
  }
}

/** The risk an agent's account import touches (spec §4.1 quater): no tool of this plugin reaches it. */
export const ACCOUNT_CONNECT_RISK = `${SERVICE_ID}.account-connect`;

/**
 * The name of the call the host's import route is decided as (`POST /api/accounts/import`):
 * in the audit, the mission log and the approval request. Not a tool: it carries no `__`,
 * so no door can call it.
 */
export const ACCOUNT_IMPORT_CALL = `${SERVICE_ID}.account-import`;

/**
 * The slice an account import touches: the verb leaf `connect` of the service it connects
 * (`service[<service>]`, never the grant level's name `account`: the call sits at root).
 * Pure, like `classifyVaubaan`; the key is never an argument.
 */
export function classifyAccountImport(service: unknown): ClassifyOutcome {
  const id = idOf(service);
  if (id === null) return { denied: MALFORMED_SERVICE };
  return { slices: [slice([name('service'), identSegment(id), name('connect')], 'W')] };
}
