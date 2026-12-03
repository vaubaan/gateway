/**
 * The grammar of a Notion id, for `classify` and `execute` alike.
 *
 * ADR : docs/decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md.
 *
 * Notion writes a page, database, data source, comment or teamspace id as a
 * UUID, dashed or not, in any case. The plugin keeps one form : lower case,
 * dashed. Anything else is refused, never escaped.
 */

const DASHED = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const UNDASHED = /^[0-9a-fA-F]{32}$/;

/** A Notion id in canonical form (lower case, dashed), or `null`. */
export function notionId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (DASHED.test(value)) return value.toLowerCase();
  if (!UNDASHED.test(value)) return null;
  const hex = value.toLowerCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The id as Notion writes it in a page URL : 32 hexadecimal characters. */
export function undashed(id: string): string {
  return id.replaceAll('-', '');
}
