/**
 * CatalogIndex — "does this RiskId exist in the loaded catalogs?"
 *
 * The store checks every risk id it is asked to persist in `label_rights` against
 * this index at write time, so that no unknown id, and therefore no wildcard or
 * sentinel, ever reaches a row (spec §10, structural test "every persisted
 * restriction is an enumerated list"). The catalogs themselves are
 * loaded from the plugin registry by the application; the store depends only on
 * this interface.
 */

import type { RiskId } from '@vaubaan/shared';
import { UnknownRiskIdError } from './errors.ts';

export interface CatalogIndex {
  has(riskId: RiskId): boolean;
  /**
   * The label levels that may carry a right on this id (risk model §4.7, "A label offers the
   * actions of its type only"): an SDK 6 root action is carried at `root` or the root type's id,
   * any other at its type. `null` for a 5.x id, which no type bounds at save. Absent: none is
   * bounded.
   */
  levelOf?(riskId: RiskId): readonly string[] | null;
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

/**
 * The rights of `rights` given to a label of another level than their action's, each with its
 * action's level: what `replaceSorting` refuses (risk model §4.7). Pure.
 */
export function rightsOutsideTheirType(
  catalog: CatalogIndex,
  rights: readonly { readonly label: string; readonly riskId: RiskId }[],
  levelOfLabel: (label: string) => string | undefined,
): { readonly label: string; readonly riskId: RiskId; readonly level: string }[] {
  if (catalog.levelOf === undefined) return [];
  return rights.flatMap((right) => {
    const allowed = catalog.levelOf?.(right.riskId) ?? null;
    const held = levelOfLabel(right.label);
    if (allowed === null || held === undefined || allowed.includes(held)) return [];
    return [{ ...right, level: allowed[0] ?? '' }];
  });
}
