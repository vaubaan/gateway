/**
 * Classifier of the `template` service : `(tool, args, resources) → slices`.
 *
 * Spec : docs/spec/gateway-risk-model.md §7 ; docs/spec/vaubaan-gateway.md §10
 *        ("a classification error is a security hole").
 *
 * Pure : no IO, no credential, no `Date`. Every tool maps to at least one
 * slice ; a call the plugin cannot place on the data model is `denied`
 * (never silently mapped to a broad slice).
 *
 * The classifier itself checks that a named workspace is one of the
 * mission's resources (`resolveWorkspace`) and refuses the call otherwise.
 * The gateway's resource stage runs on the slices this function returns and
 * only recognises refs the account has discovered, so a ref it has never
 * seen would not be caught there : the plugin is the place that knows which
 * argument names the resource. `execute` resolves the workspace with the
 * same function, so the slice always names the workspace the call runs on.
 */

import {
  parseSlice,
  unknownResource,
  type ClassifyOutcome,
  type Denial,
  type Resource,
  PATH_IDENT,
  pathIdent,
} from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import { ACCOUNT_TYPE, WORKSPACE_TYPE } from './resource-types.ts';

/** The SDK's path identifier grammar, re-exported for this plugin's modules. */
export { PATH_IDENT, pathIdent };

/** Refusal sentence of a missing or malformed widget id, shared with `execute`. */
export const MALFORMED_WIDGET_ID = 'widget_id: missing or malformed';

export function classifyTemplate(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const workspace = resolveWorkspace(args, resources);
  if ('denied' in workspace) return { denied: workspace.denied };
  const ws = workspace.ref;

  switch (tool) {
    case TOOL.listWidgets:
      return { slices: [parseSlice(`${SERVICE_ID}.workspace[${ws}].widget[*].R`)] };
    case TOOL.getWidget: {
      const id = pathIdent(args.widget_id);
      if (!id) return { denied: MALFORMED_WIDGET_ID };
      return { slices: [parseSlice(`${SERVICE_ID}.workspace[${ws}].widget[${id}].R`)] };
    }
    case TOOL.updateWidget: {
      const id = pathIdent(args.widget_id);
      if (!id) return { denied: MALFORMED_WIDGET_ID };
      return { slices: [parseSlice(`${SERVICE_ID}.workspace[${ws}].widget[${id}].W`)] };
    }
    case TOOL.deleteWidget: {
      const id = pathIdent(args.widget_id);
      if (!id) return { denied: MALFORMED_WIDGET_ID };
      // The verb leaf : this slice touches `widget-delete` AND `widget-write`
      // (whose pattern `widget[**].W` covers it), so a mission needs both.
      return { slices: [parseSlice(`${SERVICE_ID}.workspace[${ws}].widget[${id}].delete.W`)] };
    }
    default:
      return { denied: `unknown tool '${tool}'` };
  }
}

/**
 * The workspace a call targets, for `parts`, `classify` and `execute` alike: `args.workspace`,
 * a well-formed ref of one of the workspaces given. Anything else is refused, naming no
 * resource and counting none, and a missing one is never deduced, not even the only one
 * (handbook plugin-sdk-6-porting, "What a refusal of parts() says": `parts` sees every
 * workspace of the account, the mission's and the others).
 */
export function resolveWorkspace(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): { ref: string } | Denial {
  // The workspaces: the account, the root discovery lists above them, is never a call's.
  const own = resources.filter((r) => r.service === SERVICE_ID && r.type !== ACCOUNT_TYPE);
  if (args.workspace === undefined) return { denied: WORKSPACE_MISSING };
  const explicit = pathIdent(args.workspace);
  if (!explicit) return { denied: 'workspace: malformed ref' };
  return own.some((r) => r.ref === explicit)
    ? { ref: explicit }
    : unknownResource(WORKSPACE_TYPE, explicit);
}

/** The refusal of a call that names no workspace. */
export const WORKSPACE_MISSING = 'workspace: argument missing; name one with workspace.';
