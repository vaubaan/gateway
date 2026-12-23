/**
 * Arguments of the `template` service: the workspace resolver and its refusals, that `parts`
 * (SDK 6), `execute` and the 5.x `classify` share.
 *
 * Spec : docs/spec/gateway-risk-model.md §7 ; docs/spec/vaubaan-gateway.md §10
 *        ("a classification error is a security hole").
 *
 * Pure : no IO, no credential, no `Date`. A named workspace must be one of the mission's
 * resources (`resolveWorkspace`) ; `execute` resolves it with the same function, so the call
 * runs on the workspace it was placed on.
 */

import { unknownResource, type Denial, type Resource, pathIdent } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';
import { ACCOUNT_TYPE, WORKSPACE_TYPE } from './resource-types.ts';

/** Refusal sentence of a missing or malformed widget id, shared with `execute`. */
export const MALFORMED_WIDGET_ID = 'widget_id: missing or malformed';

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
