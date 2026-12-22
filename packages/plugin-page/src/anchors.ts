/**
 * The anchors of a service's page (website spec §2.3 section 3, gateway spec §4.2
 * "Reference"): every action has `#action-<id>`, every resource type `#type-<id>`, and the
 * connect guide `#connect`. The page sets them and every other page links to them through
 * these functions, so a link and its target cannot drift. Pure and browser-safe: the
 * gateway's `lib/services/links.ts` imports this entry alone.
 */

/** The anchor of an action, from its id (`action-github.branch-write`). */
export function actionAnchorOf(actionId: string): string {
  return `action-${actionId}`;
}

/** The anchor of a resource type of the plugin (`type-branch`). */
export function typeAnchorOf(typeId: string): string {
  return `type-${typeId}`;
}

/** The section's anchor on a service's page: where its connect guide lives. */
export const CONNECT_ANCHOR = 'connect';
