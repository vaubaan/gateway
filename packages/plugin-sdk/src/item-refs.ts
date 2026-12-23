/**
 * The ref of an item unique only inside its parent (a branch `main` of every repository),
 * and the ref of the topmost item it names.
 *
 * ADR : docs/decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md
 *       (amendment 2026-12-08, "GitHub granted by branch").
 *
 * Such a ref joins the parent's ref and the identifier (`acme/web:main`). No identifier
 * holds the separator (`:` is outside every git name), so a qualified ref never equals an
 * unqualified one. Pure.
 */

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
