/**
 * How the `vaubaan` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/vaubaan.md.
 *
 * Pure: no IO, no clock. The account is the person's own place on this gateway, the root
 * and only resource type (risk model §4.7, single-resource accounts): every call is one part
 * on it, its action named by the act.
 *
 *   list_my_accounts, preview_mission, get_catalog   vaubaan.read-setup
 *   list_my_missions                                 vaubaan.read-missions
 *   preview_mission with `mission_id`                + vaubaan.read-missions
 *   issue_mission                                    vaubaan.mission-issue
 *   rename_mission                                   vaubaan.mission-rename
 *   edit_mission                                     vaubaan.mission-edit
 *   rotate_mission_token                             vaubaan.mission-key-rotate
 *   revoke_mission                                   vaubaan.mission-revoke
 *   upload_plugin                                    vaubaan.plugin-upload
 *   plugin_status                                    vaubaan.plugin-read
 *
 * The arguments are refused here only where the act needs them (an undeclared argument, a
 * missing or malformed id); the host reads every argument again with its own schemas.
 */

import {
  declaredArgumentsOf,
  ROOT_UNKNOWN,
  rootResourceOf,
  undeclaredArgumentDenial,
  type Part,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { idOf, MALFORMED_MISSION_ID, MALFORMED_SERVICE } from './classify.ts';
import { actOf, SERVICE_ID, type VaubaanActName } from './identity.ts';
import { ACCOUNT_TYPE, vaubaanResourceTypes } from './resource-types.ts';
import { vaubaanTools } from './tools.ts';

const DECLARED_ARGUMENTS = declaredArgumentsOf(vaubaanTools);

/** The action of each act. */
export const ACTION_OF_ACT = {
  listMyAccounts: `${SERVICE_ID}.read-setup`,
  previewMission: `${SERVICE_ID}.read-setup`,
  getCatalog: `${SERVICE_ID}.read-setup`,
  listMyMissions: `${SERVICE_ID}.read-missions`,
  issueMission: `${SERVICE_ID}.mission-issue`,
  renameMission: `${SERVICE_ID}.mission-rename`,
  editMission: `${SERVICE_ID}.mission-edit`,
  rotateMissionToken: `${SERVICE_ID}.mission-key-rotate`,
  revokeMission: `${SERVICE_ID}.mission-revoke`,
  uploadPlugin: `${SERVICE_ID}.plugin-upload`,
  pluginStatus: `${SERVICE_ID}.plugin-read`,
} as const satisfies Record<VaubaanActName, string>;

/** The action an agent's account import is decided on (spec §4.1 quater): no tool reaches it. */
export const ACCOUNT_CONNECT_ACTION = `${SERVICE_ID}.account-connect`;

function part(root: string, action: string): Part {
  return { type: ACCOUNT_TYPE, resource: root, action };
}

/** The account's root among the resources, by the SDK's rule. */
function rootOf(resources: readonly Resource[]): string | undefined {
  return rootResourceOf(resources, vaubaanResourceTypes)?.ref;
}

/** Acts that name one mission, and must name it well. */
const NAMES_A_MISSION: ReadonlySet<VaubaanActName> = new Set([
  'renameMission',
  'editMission',
  'rotateMissionToken',
  'revokeMission',
]);

export function partsOfVaubaan(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const act = actOf(tool);
  if (act === null) return { declined: `unknown tool '${tool}'` };
  const undeclared = undeclaredArgumentDenial(DECLARED_ARGUMENTS, tool, args);
  if (undeclared !== null) return { declined: undeclared };
  if (NAMES_A_MISSION.has(act) && idOf(args.mission_id) === null) {
    return { declined: MALFORMED_MISSION_ID };
  }
  if ((act === 'listMyMissions' || act === 'previewMission') && args.mission_id !== undefined) {
    if (idOf(args.mission_id) === null) return { declined: MALFORMED_MISSION_ID };
  }
  if (act === 'getCatalog' && idOf(args.service) === null) return { declined: MALFORMED_SERVICE };
  const root = rootOf(resources);
  if (root === undefined) return { declined: ROOT_UNKNOWN };
  const parts = [part(root, ACTION_OF_ACT[act])];
  if (act === 'previewMission' && args.mission_id !== undefined) {
    parts.push(part(root, ACTION_OF_ACT.listMyMissions));
  }
  return { parts };
}

/** The part an account import is decided on: the service it connects is checked, never a part. */
export function partsOfAccountImport(
  service: unknown,
  resources: readonly Resource[],
): PartsOutcome {
  if (idOf(service) === null) return { declined: MALFORMED_SERVICE };
  const root = rootOf(resources);
  if (root === undefined) return { declined: ROOT_UNKNOWN };
  return { parts: [part(root, ACCOUNT_CONNECT_ACTION)] };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const vaubaanToolActions: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  vaubaanTools.map((tool) => {
    const act = actOf(tool.name) as VaubaanActName;
    const actions: string[] = [ACTION_OF_ACT[act]];
    if (act === 'previewMission') actions.push(ACTION_OF_ACT.listMyMissions);
    return [tool.name, actions];
  }),
);
