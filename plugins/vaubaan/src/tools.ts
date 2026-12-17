/**
 * MCP tools of the `vaubaan` service: the seven acts of the retired management
 * door, with the names, arguments and answers it published, and the two it never
 * had (`rename_mission`, `edit_mission`), prefixed `vaubaan__`.
 *
 * Handbook : docs/handbook/services/vaubaan.md.
 *
 * **The descriptions are read by a language model**, which composes a mission
 * from them with no other documentation. They state the rules of issuance where
 * the model needs them — a mission picks accounts and labels, the labels' rights
 * are their owners', the user is the creator and validators answer every request —
 * and they say what these tools cannot do, so that an agent refused by its mission
 * does not come looking for a way around here.
 *
 * `tool-schemas.json` is the JSON Schema of each tool's arguments, keyed by act.
 * The host reads the same arguments with its own zod schemas and holds the file
 * to them (`apps/gateway/src/server/vaubaan/inputs.test.ts`); the file is written
 * by `npm run vaubaan:schemas` in `apps/gateway`, never by hand.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { ACT, SERVICE_ID, TOOL, type VaubaanActName } from './identity.ts';
import schemas from './tool-schemas.json' with { type: 'json' };

/** What an agent reads first: the order of the calls and the rules, in one place. */
const ORDER_OF_CALLS =
  'Order of the calls: `vaubaan__list_my_accounts` (the accounts and their labels) → `vaubaan__preview_mission` until it answers `ok: true` → `vaubaan__issue_mission`. To change one: `vaubaan__list_my_missions` with `mission_id` (its `draft`) → `vaubaan__preview_mission` with that `mission_id` → `vaubaan__edit_mission`. `vaubaan__get_catalog` explains what each right means.';

/** What a mission is, said once where an agent composes one. */
const WHAT_A_MISSION_IS =
  'A mission is accounts and, on each, the labels it picks: it reaches the resources the account’s rules put in those labels, and may do there what each label’s rights allow (each action `auto` or `approval`, with a quota per period and a rate). The rights are the label’s, set by the account’s owners: a draft never carries an action, a gate, a quota or a trust level, and a mission never gets more than its labels allow.';

const DESCRIPTIONS: Readonly<Record<VaubaanActName, string>> = {
  listMyAccounts: [
    'Lists the accounts the user may build a mission from: owned, or shared with them directly or through a group.',
    'For each account: `labels` — each with its `name` (what a draft picks), the `resources` the rules put in it now, its `rights` (empty: it grants nothing yet) and its `actions` (per macro-action: trust level, what asks first) —, and `in_no_label`, resources no mission reaches. `*root` is the built-in label for the account itself, under the service’s word (calls that name no resource: creations, lists across labels, tools touching no account data); picked like any label.',
    WHAT_A_MISSION_IS,
    'Call this first.',
    ORDER_OF_CALLS,
    'A Vaubaan account is listed too; a mission issued here never carries one.',
    'To connect a new account by its key, call `vaubaan__how_to_connect_account`: never pass a secret to an MCP tool.',
  ].join(' '),
  getCatalog: [
    'Returns the risk catalog of one service as explicit RiskIds — label, reason, row and the reason of the row, qualifier, macro-action —, its `macro_actions` with every risk and its base budget, and `trust_levels`: per trust level, the gate each row gets (`null`: left out) and the factor on the base budget, as the owners’ presets use them.',
    'Each risk sits in a row (`row`): 1 harmless, 2 worth a look, 3 repairable at a price, 4 cannot be repaired.',
    'It explains the `rights` of `vaubaan__list_my_accounts`; nothing here is written into a mission. Pass `account_id` to have each id list the labels of that account that grant it (`granted_on`).',
    'For a service the user has no account of yet, call `vaubaan__how_to_connect_account`: never pass a secret to an MCP tool.',
  ].join(' '),
  listMyMissions: [
    'Lists the missions of the user, newest first — the ones they created (`role: creator`) and the ones another user shared with them as a member (`role: member`, read-only here) —: state (`active`, `expired`, `orphaned`, `revoked`), `orphan` — why an orphaned mission lost its authority and whether it can come back —, `lost_accounts` — accounts that no longer serve a mission still running on its others —, the labels it picks on each account with their `actions` (each macro-action at its trust level, and what asks first), the rights of those labels with what is left of each quota this period (`policy`), the masked token prefix, and `issued_via`: the mission whose agent issued it (`this_mission` when it is the mission making this call).',
    'With `mission_id`, returns that mission with each label’s resources and rights, and — for a mission the user created — `draft`: the mission as a draft, the starting point of `vaubaan__edit_mission`.',
    'Reading only: a quota cannot be given back, a period reset or a label’s rights changed from here — validators and owners do that in the web interface, when the executing agent hands them the URL of a refusal.',
  ].join(' '),
  previewMission: [
    'Checks a mission draft, issuing nothing. Answers `ok`, the `issues` that block it, `notices` (a label that grants nothing yet, or holds no resource), and per account the labels picked with what each reaches and grants now.',
    WHAT_A_MISSION_IS,
    'A draft account names its account by `account_id` (or by `service` when the user has one account of it) and lists `labels` by name; without `labels`, it picks every label of the account. Pick only the labels the task needs. `expires_at` is mandatory (it may be null).',
    'Call it until `ok` is true, then pass the same draft to `vaubaan__issue_mission`. A label whose rights do not cover the task is changed by its owners, not here: tell the user.',
    'With `mission_id`, previews an edit of that mission (see `vaubaan__edit_mission`).',
  ].join(' '),
  issueMission: [
    'Issues a mission from a draft that `vaubaan__preview_mission` accepts. The creator is the user, not you: the mission appears under their name, marked as prepared by the mission making this call; the validators of each account answer the requests it raises (more quota, an action to approve, another label) in the web interface.',
    'The answer contains `token.secret` — the mission token, shown this once and never again — and `bootstrap_kit`: the environment variable, the MCP configuration and the instruction block to give the agent that will execute the mission. Do not write the token anywhere but where the kit says.',
    'A draft that cannot be issued as written is refused whole, with its `issues`; nothing is narrowed silently. A draft that carries a Vaubaan account is refused (`vaubaan-account-not-allowed`): a mission issued here never prepares missions itself. A mission issued here ends when this mission ends at the latest: a later `expires_at`, or none, is refused (`outlives-calling-mission`). Issue the narrowest mission that does the task: the mission and its labels are visible to the user. A label reaches what the rules put in it at each call, resources found later included, with the rights its owners set at that time.',
  ].join(' '),
  renameMission: [
    'Renames a mission this mission prepared: the name they read in the web interface and in the mission’s History. Nothing else changes — accounts, labels, keys, the agent’s work.',
    'Same rules as a name at issuance: not empty, at most 120 characters. The change is one version in the mission’s History, marked as made by the mission making this call.',
    'A mission this mission did not prepare (`issued_via.this_mission` in `vaubaan__list_my_missions`) — the user’s own, another mission’s — is refused with `mission-not-issued-here`: a user who reaches it renames it in the web interface. A mission the user is only a member of is not found. This mission never renames itself here (`self-not-allowed`): the user does, in the web interface. A revoked or orphaned mission is not renamed (`mission-inactive`).',
  ].join(' '),
  editMission: [
    'Changes a mission this mission prepared, after issuance, as "Edit mission" does in the web interface: name, accounts, the labels picked on each, and end. The draft is the whole mission after the edit, in the shape `vaubaan__issue_mission` takes: start from `draft` in `vaubaan__list_my_missions` with `mission_id`, change what the task needs, and check it with `vaubaan__preview_mission` and the same `mission_id`.',
    'It applies at once to the same keys and mission log: consumed stays consumed, a label added starts at zero, a label removed is refused from the next call, and requests the removal makes moot are closed. The answer lists what changed (`changes`); the edit is one version in the mission’s History, marked as made by the mission making this call.',
    'An edit that cannot be applied as written is refused whole, with its `issues`; nothing is narrowed silently. A draft that carries a Vaubaan account is refused (`vaubaan-account-not-allowed`). A mission this mission did not prepare (`issued_via.this_mission` in `vaubaan__list_my_missions`) — the user’s own, another mission’s — is refused with `mission-not-issued-here`: a user who reaches it changes it in the web interface. This mission never edits itself here (`self-not-allowed`); a mission the user is only a member of is not found; its end is never set past this mission’s own (`outlives-calling-mission`); a revoked or orphaned mission is not edited (`mission-inactive`). Widen a mission only as far as the task needs: the user sees every version.',
  ].join(' '),
  rotateMissionToken: [
    'Replaces the token of an active mission that this mission issued (`issued_via.this_mission` in `vaubaan__list_my_missions`): the previous token stops working at once, the mission, its labels, its mission log and its counts are unchanged.',
    'A mission the user issued in the web interface, or that another mission issued, is refused with `mission-not-issued-here`: the user rotates those themselves. This mission’s own token is never rotated here (`self-not-allowed`).',
    'The answer contains the new `token.secret`, shown this once, and the bootstrap kit.',
    'Use it when a token leaked or was lost. A revoked or expired mission is not rotated: issue a new one. An orphaned mission is not rotated either: it refuses every call until the user’s authority returns, and its token then works again.',
  ].join(' '),
  uploadPlugin: [
    'Uploads the archive of a plugin to this instance (`archive_base64`: the bytes of the `.tgz` that `vaubaan-plugin build` writes, in base64; at most 16 MB). Only when the user is an administrator of the instance (`administrator-only` otherwise).',
    'The archive is checked without running any of its code and stays inert: the answer gives `activation_url`, the page where an administrator reads the permissions it adds and activates it. It then starts on trial at the next start of the instance. You never activate, roll back nor remove a plugin: hand the URL to the user.',
    'An archive this gateway does not read, built for another SDK, unsigned and not allowed by the configuration, or using an id of the image is refused (`plugin-refused`, with `reason`).',
  ].join(' '),
  pluginStatus: [
    'Lists the plugins this instance runs (`plugins`: id, version, origin — the image, installed here, or pinned by the operator) and every installed version (`installed`: state, trust, why it did not load). Only when the user is an administrator of the instance.',
  ].join(' '),
  revokeMission: [
    'Ends a mission this mission prepared, for good: its token is refused from now on. It cannot be undone; a new mission must be issued.',
    'Use it when the task is finished or the token leaked. An orphaned mission can be revoked too: that closes it for good. It does not touch the user’s accounts, shares or other missions. A mission this mission did not prepare (`issued_via.this_mission` in `vaubaan__list_my_missions`) — the user’s own, another mission’s — is refused with `mission-not-issued-here`: a user who reaches it revokes it in the web interface. This mission never revokes itself here (`self-not-allowed`): the user does, in the web interface.',
  ].join(' '),
};

/** The JSON Schema of one act's arguments, read from `tool-schemas.json`. */
function schemaOf(act: VaubaanActName): McpToolDeclaration['inputSchema'] {
  const all = schemas as Readonly<Record<string, unknown>>;
  const schema = all[ACT[act]];
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
    throw new Error(`${SERVICE_ID}: tool-schemas.json has no schema for '${ACT[act]}'`);
  }
  const record = schema as Record<string, unknown>;
  if (record.type !== 'object' || typeof record.properties !== 'object') {
    throw new Error(`${SERVICE_ID}: the schema of '${ACT[act]}' does not describe an object`);
  }
  // The whole document is forwarded (`additionalProperties`, `$defs`…).
  return { ...record, type: 'object' };
}

export const vaubaanTools: readonly McpToolDeclaration[] = (
  Object.keys(TOOL) as VaubaanActName[]
).map((act) => ({ name: TOOL[act], description: DESCRIPTIONS[act], inputSchema: schemaOf(act) }));

/**
 * What each tool does, in a few words a person reads at a glance
 * (`ServicePlugin.toolTitles`): the head of an approval request in the web
 * interface. For people only: never part of `tools/list`.
 */
export const vaubaanToolTitles: Readonly<Record<string, string>> = {
  [TOOL.listMyAccounts]: 'List my accounts',
  [TOOL.getCatalog]: 'Read a service’s risk catalog',
  [TOOL.listMyMissions]: 'List my missions',
  [TOOL.previewMission]: 'Preview a mission',
  [TOOL.issueMission]: 'Issue a mission',
  [TOOL.renameMission]: 'Rename a mission',
  [TOOL.editMission]: 'Change a mission',
  [TOOL.rotateMissionToken]: 'Replace a mission’s key',
  [TOOL.revokeMission]: 'Revoke a mission',
  [TOOL.uploadPlugin]: 'Upload a plugin',
  [TOOL.pluginStatus]: 'Read the installed plugins',
};
