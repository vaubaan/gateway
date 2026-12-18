/**
 * What the host hands the `vaubaan` plugin: the whole of what it can do.
 *
 * ADR : docs/decisions/platform-management-is-a-plugin-on-the-execution-door.md.
 *
 * A plugin knows neither the mission nor the budget, and this one is no
 * exception in what it is *given*: nine acts, each a function of the caller
 * and the call's arguments, implemented by the host over its mission service
 * and, for the two plugin acts, a port that uploads an inert archive and reads status.
 * There is no port to answer a request, change a label's rights, give back a count, reset a
 * period, connect, share or revoke an account, or call another service's tool:
 * none of that is reachable from here, whatever the arguments say. The host
 * builds the ports as plain objects of closures and checks, at every call,
 * that the caller never renames, edits, rotates or revokes itself
 * (`self-not-allowed`) and that a mission issued or edited here carries no Vaubaan
 * account (`vaubaan-account-not-allowed`).
 *
 * The answers are the JSON the management door published (snake_case, an
 * agent reads them); the host writes them, so the mission module's own rules
 * — what a label reaches, which accounts a mission lost — are never restated
 * in a plugin.
 */

import type { ExecuteContext, McpToolResult } from '@vaubaan/plugin-sdk';

import type { VaubaanActName } from './identity.ts';

/** Who calls: the mission whose key made the call, and the person it acts for. */
export interface VaubaanCaller {
  /** The calling mission. It never renames, edits, rotates or revokes itself here. */
  readonly missionId: string;
  /**
   * The person of the Vaubaan account the mission holds (its one user): every act is done in
   * their name, within the missions they reach and the accounts they are a user of, never
   * beyond. Not the mission's creator as such: the creator is information, never a right.
   */
  readonly userId: string;
}

/** A "no", in the shape of the execution door's refusals: a code, a sentence, what to do. */
export interface VaubaanRefusal {
  readonly code: string;
  readonly message: string;
  readonly hint: string;
  readonly [field: string]: unknown;
}

export type VaubaanAnswer =
  | { readonly ok: true; readonly data: object }
  | { readonly ok: false; readonly refusal: VaubaanRefusal };

/** One act: the caller and the call's arguments, as the agent sent them (the host reads them). */
export type VaubaanAct = (
  caller: VaubaanCaller,
  args: Readonly<Record<string, unknown>>,
) => Promise<VaubaanAnswer>;

/** The nine acts, keyed as `ACT` names them. */
export type VaubaanPorts = { readonly [A in VaubaanActName]: VaubaanAct };

/** The keys of `VaubaanPorts`: the whole of what the plugin is given. */
export const VAUBAAN_PORT_NAMES = [
  'listMyAccounts',
  'getCatalog',
  'listMyMissions',
  'previewMission',
  'issueMission',
  'renameMission',
  'editMission',
  'rotateMissionToken',
  'revokeMission',
  'uploadPlugin',
  'pluginStatus',
] as const satisfies readonly VaubaanActName[];

/**
 * The context of one allowed call, as the host hands it to the execute it
 * composed: the SDK's, plus the caller. Only the host builds it; a plugin
 * loaded through the SDK never receives a caller.
 */
export interface VaubaanExecuteContext extends ExecuteContext {
  readonly caller: VaubaanCaller;
}

/** The `execute` the host binds to its ports (`createVaubaanExecute`). */
export type VaubaanHostExecute = (
  ctx: VaubaanExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
) => Promise<McpToolResult>;
