/**
 * What the start steps read of each loaded plugin's tree (`ServiceTree`): its grant levels,
 * each catalog entry's levels, and the permissions split from another (`carries_rights_of`).
 */
import type { PluginRegistry, ServicePlugin } from '@vaubaan/plugin-sdk';
import { fallbackEntriesOf } from '@vaubaan/policy-engine';
import { ROOT_LEVEL, type RiskId } from '@vaubaan/shared';

import type { ServiceTree } from './plan';

export function serviceTreeOf(plugin: Pick<ServicePlugin, 'catalog' | 'paths'>): ServiceTree {
  const levelsOf = new Map<RiskId, readonly string[]>();
  for (const action of plugin.catalog.macro_actions ?? []) {
    for (const entry of action.entries) levelsOf.set(entry.risk_id, [action.level]);
  }
  for (const fallback of fallbackEntriesOf(plugin.catalog)) {
    levelsOf.set(fallback.id, fallback.levels ?? [ROOT_LEVEL]);
  }
  const carries = new Map<RiskId, RiskId>();
  for (const risk of plugin.catalog.risks) {
    if (risk.carries_rights_of !== undefined) carries.set(risk.id, risk.carries_rights_of);
  }
  return {
    grant: plugin.paths.grant,
    levelsOf,
    carries,
    singleResource: plugin.paths.singleResource === true,
    names: new Map(plugin.catalog.risks.map((r) => [r.id, r.label])),
  };
}

/** Every loaded plugin's tree, by service. */
export function serviceTreesOf(
  registry: Pick<PluginRegistry, 'ids' | 'get'>,
): Map<string, ServiceTree> {
  const trees = new Map<string, ServiceTree>();
  for (const id of registry.ids) {
    const plugin = registry.get(id)?.plugin;
    if (plugin) trees.set(id, serviceTreeOf(plugin));
  }
  return trees;
}
