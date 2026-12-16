/**
 * What each label of an account can decide, read from its plugin's tree (ADR
 * a-plugin-declares-its-resource-tree-from-root; risk model §4.7 "The resource tree"): every
 * macro-action names its level, the fallback the levels it is offered at, and a label holds
 * one level. Nothing is deduced: the plugin declares, the gateway reads.
 */
import type { PathsDeclaration, ServicePlugin } from '@vaubaan/plugin-sdk';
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
 * The level a label holds: root for the built-in one; an owner's label its own, set on a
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

/** How a person reads the built-in label of this plugin's accounts: its root word. */
export function rootWordOf(plugin: Pick<ServicePlugin, 'paths'> | undefined): string {
  return plugin?.paths.root.word.one ?? 'account';
}
