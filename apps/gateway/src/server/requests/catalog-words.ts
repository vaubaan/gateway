/**
 * The words a request page says of a permission, read from the plugins' catalogs: the
 * permission's label, and the macro-action it belongs to with its service's name.
 *
 * single-process only by nature: per-process memos of a pure function of one catalog. Keyed
 * by the catalog, never by service id: activating another version swaps the registered
 * plugin without a restart, and its words must follow.
 */
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import { macroActionsOf, unqualifyRiskId } from '@vaubaan/policy-engine';
import { parseRiskId, type RiskCatalog, type RiskId } from '@vaubaan/shared';

import { enumerateCatalog } from '../../lib/missions/catalog-view';
import { catalogOfPlugin } from '../accounts/actions-catalog';

/** A macro-action a request is about, as the inbox names it: "Set up" on Stripe. */
export interface RequestAction {
  readonly id: string;
  readonly label: string;
  /** The plugin's display name: "Stripe". */
  readonly service: string;
}

type Registry = Pick<PluginRegistry, 'get'>;

const labels = new WeakMap<RiskCatalog, ReadonlyMap<RiskId, string>>();
const actions = new WeakMap<RiskCatalog, ReadonlyMap<RiskId, { id: string; label: string }>>();

/** The catalog of the risk's plugin: its SDK 6 actions' (`catalogOfPlugin`), else its own. */
function catalogOf(registry: Registry, riskId: RiskId) {
  const service = parseRiskId(riskId)?.service;
  const plugin = service ? registry.get(service)?.plugin : undefined;
  return plugin ? { catalog: catalogOfPlugin(plugin), displayName: plugin.displayName } : undefined;
}

/** The catalog label of a risk (of its base for `gmail[partners].send-to`); its id when gone. */
export function riskLabelOf(registry: Registry, riskId: RiskId): string {
  const catalog = catalogOf(registry, riskId)?.catalog;
  if (!catalog) return riskId;
  let known = labels.get(catalog);
  if (!known) {
    known = new Map(enumerateCatalog(catalog).map((risk) => [risk.risk_id, risk.label]));
    labels.set(catalog, known);
  }
  return known.get(riskId) ?? known.get(unqualifyRiskId(riskId)) ?? riskId;
}

/**
 * The macro-actions the risks belong to, each once, in the order of the risks; a risk of no
 * macro-action (a deprecated entry, a service gone) adds none.
 */
export function requestActionsOf(registry: Registry, riskIds: readonly RiskId[]): RequestAction[] {
  const found = new Map<string, RequestAction>();
  for (const riskId of riskIds) {
    const plugin = catalogOf(registry, riskId);
    if (!plugin) continue;
    let byRisk = actions.get(plugin.catalog);
    if (!byRisk) {
      byRisk = new Map(
        macroActionsOf(plugin.catalog).flatMap((action) =>
          action.entries.map((entry) => [entry.risk_id, { id: action.id, label: action.label }]),
        ),
      );
      actions.set(plugin.catalog, byRisk);
    }
    const action = byRisk.get(riskId) ?? byRisk.get(unqualifyRiskId(riskId));
    if (!action) continue;
    const key = `${plugin.catalog.service}/${action.id}`;
    if (!found.has(key)) found.set(key, { ...action, service: plugin.displayName });
  }
  return [...found.values()];
}
