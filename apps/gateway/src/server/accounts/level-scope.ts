/**
 * The level each label of an account holds, read from its plugin's tree (ADR
 * a-plugin-declares-its-resource-tree-from-root; risk model §4.7 "The resource tree"): a label
 * holds one level. Nothing is deduced: the plugin declares, the gateway reads. What each level
 * decides is `levelScopeOfActions` (`actions-catalog.ts`).
 */
import {
  NAME_FIELD,
  rootTypeOf,
  type PathsDeclaration,
  type ResourceType,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import { ROOT_LEVEL } from '@vaubaan/shared';

import type { SortingLabelRecord } from '../store/repositories/account-sorting';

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

/** The view of a plugin without resource types: root alone, in the gateway's word. */
const NO_LABEL_PATHS: PathsDeclaration = Object.freeze({
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [],
  grant: [],
  userLabels: [],
  ruleCanName: [],
  presets: [],
});

/**
 * The paths the sorting reads for a plugin's labels. An SDK 6 plugin's, built from its
 * resource types alone (risk model §4.7), nothing read from its `paths`: its labels hold every
 * type but the root (the root type itself when it is the only one), each in its word, the root
 * in the root type's; each of those types is labelled by hand and by a pattern on its name,
 * with the type's `example` when it declares one, and a rule may name its labels. No service
 * label, no qualifying level, no preset (its default rules are written at connection, risk
 * model §2.3), no 5.x `ruleFields`: the sorting reads the types' fields from `resourceTypes`
 * (`sorting-declared.ts`). The name field's word is the one the label types share; absent when
 * they say `name` or differ. A plugin that declares no resource types (SDK 5.x): no label but
 * root, as its catalog is empty (`catalogOfPlugin`); nothing of its `paths` is read.
 */
export function labelPathsOf(plugin: {
  readonly resourceTypes?: readonly ResourceType[];
}): PathsDeclaration {
  const types = plugin.resourceTypes;
  if (types === undefined) return NO_LABEL_PATHS;
  const known = LABEL_PATHS.get(plugin);
  if (known) return known;
  const paths = pathsOfTypes(types);
  LABEL_PATHS.set(plugin, paths);
  return paths;
}

function pathsOfTypes(types: readonly ResourceType[]): PathsDeclaration {
  const root = rootTypeOf(types);
  if (root === undefined) throw new Error('resourceTypes: no root, the plugin does not load');
  // A plugin of the root type alone (vaubaan): its labels hold that type.
  const below = types.filter((type) => type !== root);
  const own = below.length > 0 ? below : types;
  const nameWords = new Set(own.map((type) => type.nameWord ?? NAME_FIELD));
  const [nameWord] = nameWords;
  return {
    root: { word: root.word },
    levels: own.map((type) => ({ entity: type.id, word: type.word })),
    grant: own.map((type) => type.id),
    userLabels: own.map((type) => ({
      level: type.id,
      ...(type.example !== undefined
        ? { pattern: { on: 'name' as const, example: type.example } }
        : {}),
      byHand: true,
    })),
    ruleCanName: own.map((type) => type.id),
    ...(nameWords.size === 1 && nameWord !== undefined && nameWord !== NAME_FIELD
      ? { nameWord }
      : {}),
    presets: [],
  };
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
  plugin: { readonly resourceTypes?: readonly ResourceType[] } | undefined,
): string {
  return plugin ? labelPathsOf(plugin).root.word.one : 'account';
}
