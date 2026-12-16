/**
 * The level of the resource tree a call's slice reaches (SDK 5.0.0, ADR
 * a-plugin-declares-its-resource-tree-from-root): the grant level of each item of the
 * account it names, else root (`ROOT_LEVEL`), the account itself. The one reading the host's
 * placement (`candidateHoldings`) and a plugin's level proof (`assertLevelsMatchExamples`)
 * share. Pure.
 *
 * - An item of the account the slice names (an identifier, a list value, a qualified ref:
 *   `itemRefsOfSlice`) is at its resource's level: `Resource.level`, else the grant's one level.
 * - An item named at a qualified grant level that the account does not list yet (a branch made
 *   since the last discovery) is at that level: the host places it by the rules.
 * - On an account of one resource (`paths.singleResource`), a slice naming none reaches it.
 * - Anything else reaches root.
 */
import { ROOT_LEVEL, type Resource, type Slice } from '@vaubaan/shared';

import { itemRefsOfSlice, qualifiedItemsOnSlice } from './item-refs.ts';
import type { PathsDeclaration } from './paths.ts';

type TreePaths = Pick<PathsDeclaration, 'levels' | 'grant'> &
  Partial<Pick<PathsDeclaration, 'singleResource'>>;

/** A resource's grant level: the one it gives, when a grant level, else the grant's only one. */
export function grantLevelOf(
  paths: Pick<PathsDeclaration, 'grant'>,
  resource: Pick<Resource, 'level'>,
): string | null {
  if (resource.level !== undefined && paths.grant.includes(resource.level)) return resource.level;
  return paths.grant.length === 1 ? (paths.grant[0] ?? null) : null;
}

/** The levels one slice reaches, each once: grant levels, or `[ROOT_LEVEL]`. */
export function levelsOfSlice(
  paths: TreePaths,
  slice: Slice,
  resources: readonly Pick<Resource, 'ref' | 'level'>[],
): string[] {
  const byRef = new Map(resources.map((r) => [r.ref, r] as const));
  const levels = new Set<string>();
  for (const ref of itemRefsOfSlice(paths, slice)) {
    const resource = byRef.get(ref);
    if (resource === undefined) continue;
    const level = grantLevelOf(paths, resource);
    if (level !== null) levels.add(level);
  }
  for (const item of qualifiedItemsOnSlice(paths, slice)) {
    if (item.ref !== null && !byRef.has(item.ref) && paths.grant.includes(item.level)) {
      levels.add(item.level);
    }
  }
  if (levels.size > 0) return [...levels];
  if (paths.singleResource === true && resources.length === 1) {
    const level = grantLevelOf(paths, resources[0] as Pick<Resource, 'level'>);
    if (level !== null) return [level];
  }
  return [ROOT_LEVEL];
}
