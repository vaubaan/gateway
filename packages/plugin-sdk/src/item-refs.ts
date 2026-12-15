/**
 * The items a slice names, level by level, as refs the host compares with an account's
 * items (SDK 3.2.0, `PathLevel.qualifiedBy`).
 *
 * ADR : docs/decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md
 *       (amendment 2026-12-08, "GitHub granted by branch").
 *
 * An item's ref is the identifier the slice carries at its level (`prj_x`), except at a
 * level `qualifiedBy` another: there an identifier is unique only inside its parent (a
 * branch `main` of every repository), so the ref joins the parent's ref and the
 * identifier (`acme/web:main`). No slice identifier holds the separator (`:` is outside
 * the slice grammar, and outside every git name), so a qualified ref never equals an
 * identifier. Pure.
 */

import type { Slice } from '@vaubaan/shared';

import type { PathsDeclaration } from './paths.ts';

/** Between a parent's ref and an identifier in a qualified ref. */
export const QUALIFIED_REF_SEPARATOR = ':';

/** The ref of an item at a level `qualifiedBy` another: `acme/web` and `main` → `acme/web:main`. */
export function qualifiedRef(parentRef: string, ident: string): string {
  return `${parentRef}${QUALIFIED_REF_SEPARATOR}${ident}`;
}

/** The ref of the topmost item a ref names: `acme/web:main` → `acme/web`; any other ref itself. */
export function topRefOf(ref: string): string {
  const at = ref.indexOf(QUALIFIED_REF_SEPARATOR);
  return at === -1 ? ref : ref.slice(0, at);
}

/** An item a slice names at a level `qualifiedBy` another. */
export interface QualifiedItemOnSlice {
  /** The level (`branch`). */
  readonly level: string;
  /**
   * Its ref (`acme/web:main`), or `null` when the slice names the level with no single
   * identifier there or above (a wildcard, a list, a glob): an item no one can check.
   */
  readonly ref: string | null;
  /** Its identifier at its level (`main`); `null` with `ref`. */
  readonly ident: string | null;
}

type Levels = Pick<PathsDeclaration, 'levels'>;

/** One concrete identifier (no wildcard, no list, no glob), or `null`. */
function singleIdent(segment: Slice['path'][number] | undefined): string | null {
  return segment?.kind === 'ident' && !segment.value.includes('*') ? segment.value : null;
}

/**
 * The items the slice names at each level `qualifiedBy` another, from the top of the path
 * down, a verb leaf the level declares (`alsoNamedBy`) naming one more. A level the slice reaches as a whole (`branch.R`, every branch: no bracket) names
 * no item and is not listed. Empty for a plugin without such a level.
 */
export function qualifiedItemsOnSlice(
  paths: Levels | undefined,
  slice: Slice,
): QualifiedItemOnSlice[] {
  const levels = paths?.levels ?? [];
  if (!levels.some((level) => level.qualifiedBy !== undefined)) return [];
  const refs = new Map<string, string | null>();
  const out: QualifiedItemOnSlice[] = [];
  for (let i = 0; i < slice.path.length; i += 1) {
    const segment = slice.path[i];
    if (segment?.kind !== 'name') continue;
    const own = levels.find((l) => l.entity === segment.value);
    // A verb leaf naming an item of a qualified level (`propose-to[main]`, a branch).
    const level =
      own ??
      levels.find(
        (l) => l.qualifiedBy !== undefined && l.alsoNamedBy?.includes(segment.value) === true,
      );
    if (level === undefined) continue;
    const next = slice.path[i + 1];
    if (next === undefined || next.kind === 'name') continue;
    const ident = singleIdent(next);
    if (level.qualifiedBy === undefined) {
      refs.set(level.entity, ident);
      continue;
    }
    const parent = refs.get(level.qualifiedBy) ?? null;
    const ref = ident !== null && parent !== null ? qualifiedRef(parent, ident) : null;
    // A leaf names one more item; the path's own item stays the parent of what follows.
    if (own !== undefined) refs.set(level.entity, ref);
    out.push({ level: level.entity, ref, ident: ref === null ? null : ident });
  }
  return out;
}

/**
 * Every ref the slice may name: each identifier and list value as it is (the ref of an
 * item at an unqualified level), and the qualified ref of each item it names at a level
 * `qualifiedBy` another.
 */
export function itemRefsOfSlice(paths: Levels | undefined, slice: Slice): string[] {
  const refs: string[] = [];
  for (const segment of slice.path) {
    if (segment.kind === 'ident') refs.push(segment.value);
    else if (segment.kind === 'list') refs.push(...segment.values);
  }
  for (const item of qualifiedItemsOnSlice(paths, slice))
    if (item.ref !== null) refs.push(item.ref);
  return refs;
}
