/**
 * The service reference of the web interface (spec §4.2 "Services"): one card
 * per shipped plugin for the index, and the catalog row of a risk id for the
 * pages that list a persisted policy. The page of one service is the plugin's
 * own (`ServicePage` of `@vaubaan/plugin-page`).
 *
 * Everything here is a read-only projection of the plugin registry — the
 * single service list. Pure: no IO, no store, no credential.
 */
import {
  readsLabelsOnPath,
  type PluginRegistry,
  type RegisteredPlugin,
  type ServiceIcon,
} from '@vaubaan/plugin-sdk';
import type { CredentialKind, RiskId } from '@vaubaan/shared';
import { parseRiskId } from '@vaubaan/shared/risk-id';

import { alphabetical } from '../alphabetical';
import { enumerateCatalog } from '../missions/catalog-view';
import { type CatalogRisk } from '../missions/model';

// ─────────────────────────────────────────────────────────────────────────────
// The index: one card per shipped plugin
// ─────────────────────────────────────────────────────────────────────────────

export interface ServiceCounts {
  /** Catalog entries (the fallback included). */
  readonly risks: number;
  /** Explicit ids: an entry qualified by labels counts once per label. */
  readonly risk_ids: number;
  /** The catalog's macro-actions, "Anything else" not counted. */
  readonly macro_actions: number;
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
  /** The planes of the data model, declaration order (`db`, `storage`, …). */
  readonly plane_slugs: readonly string[];
}

function countsOf({ plugin }: RegisteredPlugin, risks: readonly CatalogRisk[]): ServiceCounts {
  return {
    risks: plugin.catalog.risks.length,
    risk_ids: risks.length,
    macro_actions: plugin.catalog.macro_actions?.length ?? 0,
    tools: plugin.tools.length,
  };
}

function cardOf(registered: RegisteredPlugin, risks: readonly CatalogRisk[]): ServiceCard {
  const { plugin } = registered;
  return {
    id: plugin.id,
    name: plugin.displayName,
    version: plugin.version,
    description: plugin.description ?? null,
    // `serviceIconOf` of the SDK, spelled out.
    icon: plugin.icon ? { path: plugin.icon, color: plugin.iconColor ?? null } : null,
    credential_kind: plugin.credential.kind,
    counts: countsOf(registered, risks),
    plane_slugs: plugin.dataModel.planes.map((plane) => plane.slug),
  };
}

/** The shipped plugins, alphabetical by name. */
export function serviceCards(registry: PluginRegistry): ServiceCard[] {
  return alphabetical(
    registry
      .all()
      .map((registered) => cardOf(registered, enumerateCatalog(registered.plugin.catalog))),
    (card) => card.name,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Explaining the risks of an existing policy
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Looks up the catalog row of any explicit risk id, for the pages that list a
 * persisted policy (a mission, a share). Each service's catalog is enumerated
 * once. `null` for an id no shipped catalog declares: the page then shows the
 * bare id.
 */
export function riskExplainer(registry: PluginRegistry): (riskId: RiskId) => CatalogRisk | null {
  const cache = new Map<string, ReadonlyMap<RiskId, CatalogRisk>>();
  return (riskId) => {
    const service = parseRiskId(riskId)?.service;
    if (!service) return null;
    let rows = cache.get(service);
    if (!rows) {
      const registered = registry.get(service);
      rows = new Map(
        (registered ? enumerateCatalog(registered.plugin.catalog) : []).map((risk) => [
          risk.risk_id,
          risk,
        ]),
      );
      cache.set(service, rows);
    }
    return rows.get(riskId) ?? null;
  };
}

/**
 * Whether an item of this service needs a service label: its catalog qualifies a
 * permission by one and its plugin does not read it from the call itself.
 */
export function needsServiceLabels(registry: PluginRegistry, service: string): boolean {
  const plugin = registry.get(service)?.plugin;
  if (!plugin || readsLabelsOnPath(plugin.paths)) return false;
  return enumerateCatalog(plugin.catalog).some((risk) => risk.env !== null);
}
