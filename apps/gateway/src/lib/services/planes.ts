/**
 * Which plane of a service's data model a risk belongs to (risk model §2
 * "the data model per plane"). A service with several planes (Supabase: `db`,
 * `storage`, `auth`, `functions`) is read plane by plane in the Custom editor;
 * a service with one plane has no plane control at all.
 *
 * Nothing is declared per risk, so the plane is read from what is declared,
 * and what cannot be read is filed under `OTHER_PLANE`, never guessed: a risk
 * belongs to the plane of the first entity of its pattern that one plane alone
 * declares (`project` is the root of every Supabase plane and decides nothing;
 * `bucket` is `storage`'s). A pattern that names no such entity —
 * `supabase.**.R` — has no single plane.
 *
 * Pure and browser-safe: values come from `@vaubaan/policy-engine` only.
 */
import { parseSlice } from '@vaubaan/policy-engine';
import type { DataModel, RiskCatalog, RiskId } from '@vaubaan/shared';

/** Where the entries go whose plane cannot be read from the data. */
export const OTHER_PLANE = 'other';

/** Entity name → the one plane that declares it; an entity several planes declare is absent. */
function ownersOf(model: DataModel): ReadonlyMap<string, string> {
  const planes = new Map<string, Set<string>>();
  for (const plane of model.planes) {
    for (const entity of plane.entities) {
      const set = planes.get(entity.name) ?? new Set<string>();
      set.add(plane.slug);
      planes.set(entity.name, set);
    }
  }
  const owners = new Map<string, string>();
  for (const [entity, set] of planes) {
    const [only] = set;
    if (set.size === 1 && only !== undefined) owners.set(entity, only);
  }
  return owners;
}

/** True when the plane is worth a control: the model declares more than one. */
export function hasSeveralPlanes(model: DataModel): boolean {
  return model.planes.length > 1;
}

function planeOfPattern(pattern: string, owners: ReadonlyMap<string, string>): string | null {
  let names: string[];
  try {
    names = parseSlice(pattern).path.flatMap((segment) =>
      segment.kind === 'name' ? [segment.value] : [],
    );
  } catch {
    // expected: a pattern that does not parse names no plane
    return null;
  }
  for (const name of names) {
    const owner = owners.get(name);
    if (owner !== undefined) return owner;
  }
  return null;
}

/**
 * The planes the patterns of one catalog entry reach, model order;
 * `[OTHER_PLANE]` when no pattern names an entity of a single plane.
 */
export function planesOfPatterns(model: DataModel, patterns: readonly string[]): string[] {
  const owners = ownersOf(model);
  const found = new Set(
    patterns.flatMap((pattern) => {
      const plane = planeOfPattern(pattern, owners);
      return plane === null ? [] : [plane];
    }),
  );
  if (found.size === 0) return [OTHER_PLANE];
  return model.planes.map((plane) => plane.slug).filter((slug) => found.has(slug));
}

/** What the Custom editor needs to offer the plane filter of one service. */
export interface RiskPlanes {
  /** The planes that hold at least one risk, model order, `OTHER_PLANE` last. */
  readonly planes: readonly string[];
  /** Catalog entry id → its planes. */
  readonly by_risk: Readonly<Record<RiskId, readonly string[]>>;
}

/**
 * The planes of every entry of a catalog, or `null` when the model has one
 * plane only: there is then nothing to filter by.
 */
export function riskPlanesOf(model: DataModel, catalog: RiskCatalog): RiskPlanes | null {
  if (!hasSeveralPlanes(model)) return null;
  const byRisk: Record<RiskId, readonly string[]> = {};
  for (const entry of catalog.risks) {
    const patterns = typeof entry.matches === 'string' ? [entry.matches] : entry.matches;
    byRisk[entry.id] = planesOfPatterns(model, patterns);
  }
  const used = new Set(Object.values(byRisk).flat());
  const planes = [...model.planes.map((plane) => plane.slug), OTHER_PLANE].filter((slug) =>
    used.has(slug),
  );
  return { planes, by_risk: byRisk };
}
