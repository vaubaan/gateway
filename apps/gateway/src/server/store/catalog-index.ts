/**
 * CatalogIndex — "does this RiskId exist in the loaded catalogs?"
 *
 * The store checks every risk id it is asked to persist in `label_rights` against
 * this index at write time, with the catalog's rate ceiling, so that no unknown id, and therefore no wildcard or
 * sentinel, ever reaches a row (spec §10, structural test "every persisted
 * restriction is an enumerated list"). The catalogs themselves are
 * loaded from the plugin registry by the application; the store depends only on
 * this interface.
 */

import { exceedsRateCeiling } from '@vaubaan/policy-engine';
import type { RiskId } from '@vaubaan/shared';
import { InvariantError, UnknownRiskIdError } from './errors.ts';

export interface CatalogIndex {
  has(riskId: RiskId): boolean;
  /**
   * The catalog's per-minute rate ceiling of a known risk (`infra_limits.calls_per_minute_max`),
   * `null` when it declares none. An index without it knows no ceiling.
   */
  rateCeilingPerMinute?(riskId: RiskId): number | null;
}

/** Index over an explicit set of ids — the composition root builds one from the registry. */
export class SetCatalogIndex implements CatalogIndex {
  private readonly ids: ReadonlySet<RiskId>;

  constructor(riskIds: Iterable<RiskId>) {
    this.ids = new Set(riskIds);
  }

  has(riskId: RiskId): boolean {
    return this.ids.has(riskId);
  }
}

/** Throws `UnknownRiskIdError` listing every id the catalog does not know. */
export function assertKnownRiskIds(catalog: CatalogIndex, riskIds: readonly RiskId[]): void {
  const unknown = riskIds.filter((id) => !catalog.has(id));
  if (unknown.length > 0) throw new UnknownRiskIdError(unknown);
}

/** A right as the store writes it: its risk and its rate. */
export interface RightWithinCatalog {
  readonly riskId: RiskId;
  readonly rateLimit: number;
  readonly rateWindowSeconds: number;
}

/**
 * Throws `UnknownRiskIdError` listing every risk id the catalog does not know, then
 * `InvariantError` for the first rate faster than its catalog ceiling: what issuance refused
 * on main (`budgetProblem`), now checked where a label's rights are written.
 */
export function assertRightsWithinCatalog(
  catalog: CatalogIndex,
  rights: readonly RightWithinCatalog[],
): void {
  assertKnownRiskIds(catalog, [...new Set(rights.map((r) => r.riskId))]);
  for (const right of rights) {
    const ceiling = catalog.rateCeilingPerMinute?.(right.riskId) ?? null;
    const rate = { max: right.rateLimit, window_seconds: right.rateWindowSeconds };
    if (exceedsRateCeiling(rate, ceiling)) {
      throw new InvariantError(
        `${right.riskId}: rate limit exceeds the catalog ceiling of ${ceiling} per minute`,
      );
    }
  }
}
