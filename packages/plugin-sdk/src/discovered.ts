/**
 * What `ServicePlugin.discoverResources` returns: the resources it listed, and whether that
 * list is cut (a page limit of the service).
 *
 * When the list is cut, the host adds and updates what it saw but marks nothing as gone: a
 * resource missing from a cut list may sit on a page the plugin did not read.
 */

import type { Resource } from '@vaubaan/shared';

/** A discovery whose list is cut: the resources read, and `truncated`. */
export interface DiscoveredResources {
  readonly resources: readonly Resource[];
  readonly truncated: true;
}

/** Both forms of a discovery's answer, as one: the list, and whether it is cut. Pure. */
export function discoveredList(outcome: readonly Resource[] | DiscoveredResources): {
  readonly resources: readonly Resource[];
  readonly truncated: boolean;
} {
  if (Array.isArray(outcome)) return { resources: outcome, truncated: false };
  const cut = outcome as DiscoveredResources;
  return { resources: cut.resources, truncated: cut.truncated === true };
}
