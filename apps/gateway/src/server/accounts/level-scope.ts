/**
 * What each label of an account can decide, read from its plugin's tree (ADR
 * a-plugin-declares-its-resource-tree-from-root; risk model §4.7 "The resource tree"): every
 * macro-action names its level, the fallback the levels it is offered at, and a label holds
 * one level. Nothing is deduced: the plugin declares, the gateway reads.
 */
import { rootTypeOf, type PathsDeclaration, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { ROOT_LEVEL, type RiskId } from '@vaubaan/shared';

import type { CatalogRisk } from '../../lib/missions/model';
import { serviceTreeOf } from '../resource-tree/services';
import type { SortingLabelRecord } from '../store/repositories/account-sorting';

/**
 * The explicit permissions each level decides (`SortingCatalogView.level_scope`): root and
 * every grant level, each with the rows of `risks` whose catalog entry sits there.
 */
export function levelScopeOf(
  plugin: Pick<ServicePlugin, 'catalog' | 'paths'>,
  risks: readonly Pick<CatalogRisk, 'risk_id' | 'base_id'>[],
): Record<string, RiskId[]> {
  const levels = serviceTreeOf(plugin).levelsOf;
  const scope: Record<string, RiskId[]> = { [ROOT_LEVEL]: [] };
  for (const level of plugin.paths.grant) scope[level] = [];
  for (const risk of risks) {
    for (const level of levels.get(risk.base_id) ?? []) scope[level]?.push(risk.risk_id);
  }
  return scope;
}

/**
 * The level a label holds: root for the built-in one; a user's label its own, set on a
 * plugin granting two levels, else the grant's one level; `null`: two levels, none set.
 */
export function levelOfLabel(
  paths: Pick<PathsDeclaration, 'grant'>,
  label: Pick<SortingLabelRecord, 'builtin' | 'level'>,
): string | null {
  if (label.builtin === 'root') return ROOT_LEVEL;
  if (label.level !== null && paths.grant.includes(label.level)) return label.level;
  return paths.grant.length === 1 ? (paths.grant[0] ?? null) : null;
}

const LABEL_PATHS = new WeakMap<object, PathsDeclaration>();

/**
 * The paths the sorting reads for a plugin's labels. An SDK 6 plugin's labels hold its
 * resource types (risk model §4.7): every type but the root (the root type itself when it is
 * the only one), each in its word, the root in the root type's; no 5.x level is read. An SDK 5.x plugin: its `paths` as declared.
 */
export function labelPathsOf(
  plugin: Pick<ServicePlugin, 'paths' | 'resourceTypes'>,
): PathsDeclaration {
  const types = plugin.resourceTypes;
  if (types === undefined) return plugin.paths;
  const known = LABEL_PATHS.get(plugin);
  if (known) return known;
  const root = rootTypeOf(types);
  // A plugin of the root type alone (vaubaan): its labels hold that type.
  const below = types.filter((type) => type !== root);
  const own = below.length > 0 ? below : types;
  const paths: PathsDeclaration = {
    ...plugin.paths,
    root: root ? { ...plugin.paths.root, word: root.word } : plugin.paths.root,
    levels: own.map((type) => ({ entity: type.id, word: type.word })),
    grant: own.map((type) => type.id),
    // Its default rules are written at connection: no preset is offered (risk model §2.3).
    presets: [],
  };
  LABEL_PATHS.set(plugin, paths);
  return paths;
}

/**
 * The root type of an SDK 6 plugin whose labels hold the types below it: the account itself,
 * which is in the built-in label root whatever the rules say (risk model §2.3, §4.7).
 * `undefined` for a 5.x plugin and for one of the root type alone (vaubaan), whose labels hold
 * that type.
 */
export function labelledRootTypeOf(
  plugin: Pick<ServicePlugin, 'resourceTypes'> | null | undefined,
): string | undefined {
  const types = plugin?.resourceTypes ?? [];
  return types.length > 1 ? rootTypeOf(types)?.id : undefined;
}

/** How a person reads the built-in label of this plugin's accounts: its root word. */
export function rootWordOf(
  plugin: Pick<ServicePlugin, 'paths' | 'resourceTypes'> | undefined,
): string {
  return plugin ? labelPathsOf(plugin).root.word.one : 'account';
}
