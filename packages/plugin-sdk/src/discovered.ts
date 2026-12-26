/**
 * What `ServicePlugin.discoverResources` returns: the resources it listed, whether that list
 * is cut (a page limit of the service), and which of its lists the service refused.
 *
 * When the list is cut, the host adds and updates what it saw but marks nothing as gone: a
 * resource missing from a cut list may sit on a page the plugin did not read.
 *
 * When the service refused one list (a permission the key lacks for one resource type), the
 * plugin still returns what the other lists gave, and names the refused type in `unread` with
 * one sentence for the owner: the account page shows it beside that type (intent
 * scope-a-mission-with-my-own-labels, "Be told why a service listed none of a resource type").
 */

import type { Resource } from '@vaubaan/shared';

/** A sentence of `UnreadType.reason` at most. */
export const UNREAD_REASON_MAX_LENGTH = 400;

/**
 * One resource type whose list the service refused at this discovery. Since SDK 6.2.0; a host
 * before it ignores the field.
 */
export interface UnreadType {
  /** The id of a type of the plugin's `resourceTypes`. */
  readonly type: string;
  /**
   * For the owner, one line: what the service answered and what to do about it ("Meta refused
   * the list of Pages (code 10): generate a new token with pages_show_list"). No secret, and no
   * name or id of a resource: the page shows it to every user of the account.
   */
  readonly reason: string;
}

/** A discovery that says more than its list: cut, or with lists the service refused. */
export interface DiscoveredResources {
  readonly resources: readonly Resource[];
  /** The list is cut: nothing it misses is marked gone. */
  readonly truncated?: boolean;
  /** The types whose list the service refused. Since SDK 6.2.0. */
  readonly unread?: readonly UnreadType[];
}

/**
 * Every form of a discovery's answer, as one: the list, whether it is cut, and the lists the
 * service refused (malformed entries dropped, a reason cut to one line of
 * `UNREAD_REASON_MAX_LENGTH`). Pure.
 */
export function discoveredList(outcome: readonly Resource[] | DiscoveredResources): {
  readonly resources: readonly Resource[];
  readonly truncated: boolean;
  readonly unread: readonly UnreadType[];
} {
  if (Array.isArray(outcome)) return { resources: outcome, truncated: false, unread: [] };
  const said = outcome as DiscoveredResources;
  const unread = (Array.isArray(said.unread) ? said.unread : []).flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { type, reason } = entry as Record<string, unknown>;
    if (typeof type !== 'string' || type === '' || typeof reason !== 'string') return [];
    const line = reason.replace(/\s+/g, ' ').trim().slice(0, UNREAD_REASON_MAX_LENGTH);
    return line === '' ? [] : [{ type, reason: line }];
  });
  return { resources: said.resources, truncated: said.truncated === true, unread };
}
