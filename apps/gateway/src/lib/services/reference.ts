/**
 * The service reference of the web interface (spec §4.2 "Reference"): one card
 * per shipped plugin for the index, counted in its SDK 6 declaration (actions,
 * resource types, tools), and the catalog row of a risk id for the
 * pages that list a persisted policy. The page of one service is the plugin's
 * own (`ServicePage` of `@vaubaan/plugin-page`).
 *
 * Everything here is a read-only projection of the plugin registry — the
 * single service list. Pure: no IO, no store, no credential.
 */
import type {
  PluginRegistry,
  RegisteredPlugin,
  ServiceIcon,
  ServicePlugin,
} from '@vaubaan/plugin-sdk';
import type { CredentialKind, RiskCatalog, RiskId } from '@vaubaan/shared';
import { parseRiskId } from '@vaubaan/shared/risk-id';

import { alphabetical } from '../alphabetical';
import { enumerateCatalog } from '../missions/catalog-view';
import { type CatalogRisk } from '../missions/model';

// ─────────────────────────────────────────────────────────────────────────────
// The index: one card per shipped plugin
// ─────────────────────────────────────────────────────────────────────────────

export interface ServiceCounts {
  /** The plugin's declared actions, the retired (`deprecated`) left out. */
  readonly actions: number;
  /** Its resource types, the root included. */
  readonly types: number;
  readonly tools: number;
}

export interface ServiceCard {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  /** One line: what it connects to. */
  readonly description: string | null;
  /** The service's mark, path and colour (`serviceIconOf`); `null` when the plugin declares no icon. */
  readonly icon: ServiceIcon | null;
  /** The primary way of connecting. */
  readonly credential_kind: CredentialKind;
  readonly counts: ServiceCounts;
}

function countsOf({ plugin }: RegisteredPlugin): ServiceCounts {
  return {
    actions: (plugin.actions ?? []).filter((action) => action.deprecated !== true).length,
    types: plugin.resourceTypes?.length ?? 0,
    tools: plugin.tools.length,
  };
}

function cardOf(registered: RegisteredPlugin): ServiceCard {
  const { plugin } = registered;
  return {
    id: plugin.id,
    name: plugin.displayName,
    version: plugin.version,
    description: plugin.description ?? null,
    // `serviceIconOf` of the SDK, spelled out.
    icon: plugin.icon ? { path: plugin.icon, color: plugin.iconColor ?? null } : null,
    credential_kind: plugin.credential.kind,
    counts: countsOf(registered),
  };
}

/** The shipped plugins, alphabetical by name. */
export function serviceCards(registry: PluginRegistry): ServiceCard[] {
  return alphabetical(
    registry.all().map((registered) => cardOf(registered)),
    (card) => card.name,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Explaining the risks of an existing policy
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Looks up the catalog row of any explicit risk id, for the pages that list a
 * persisted policy (a mission, a share). Each service's catalog — its plugin's actions, as
 * `catalogOf` (the server's `catalogOfPlugin`) builds it — is enumerated once. `null` for an
 * id no loaded plugin declares as an action: the page then shows the bare id.
 */
export function riskExplainer(
  registry: Pick<PluginRegistry, 'get'>,
  catalogOf: (plugin: ServicePlugin) => RiskCatalog,
): (riskId: RiskId) => CatalogRisk | null {
  const cache = new Map<string, ReadonlyMap<RiskId, CatalogRisk>>();
  return (riskId) => {
    const service = parseRiskId(riskId)?.service;
    if (!service) return null;
    let rows = cache.get(service);
    if (!rows) {
      const registered = registry.get(service);
      rows = new Map(
        (registered ? enumerateCatalog(catalogOf(registered.plugin)) : []).map((risk) => [
          risk.risk_id,
          risk,
        ]),
      );
      cache.set(service, rows);
    }
    return rows.get(riskId) ?? null;
  };
}
