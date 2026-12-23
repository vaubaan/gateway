/**
 * Classifier of the `supabase` service : `(tool, args, resources) → slices`.
 *
 * Spec : docs/spec/gateway-risk-model.md §7 ; docs/spec/vaubaan-gateway.md §10
 *        ("a classification error is a security hole").
 * Handbook : docs/handbook/services/supabase.md.
 *
 * Pure : no IO, no credential, no `Date`. Every tool maps to at least one
 * slice ; a call the plugin cannot place on the data model is `denied`,
 * never silently mapped to a broad slice.
 *
 * ─── Cardinality markers ────────────────────────────────────────────────
 *
 * The slice DSL has no notion of cardinality, so the classifier encodes it
 * as literal identifiers in the identifier position :
 *
 *   row[bulk]   a write of rows (UPDATE/DELETE, TRUNCATE, a column rewrite…).
 *               No tool writes one identified row : `row[one]` is emitted by
 *               nothing, and the catalog entry it matched is deprecated.
 *   object[one] / object[bulk]   idem for storage paths
 *   user[one]   / user[bulk]     idem for GoTrue users
 *
 * The catalog patterns use the same literals, so `user[one].W` fires the
 * single-user write and not the bulk one, and vice versa. Where the value
 * does not matter for the risk (a schema or table name in a migration), the
 * marker `any` is emitted (`UNNAMED`, which says why it is not `[*]`) ; the
 * catalog uses `[*]` there.
 *
 * A single-user or single-object write emits the marker slice **alone**
 * (`user[one].W`, `object[one].W`). The user id or object path is validated
 * but is not a slice segment : no catalog entry names an arbitrary
 * identifier there, so it would land on the fallback, and an id spelled
 * `bulk` would be read as the bulk marker.
 *
 * ─── One project resolution, shared with execute ────────────────────────
 *
 * `resolveProjectRef(args, resources)` decides which project a call targets.
 * `execute.ts` calls the same function with the same inputs and builds every
 * URL from its answer, so the project named in the authorised slices is the
 * project the request reaches. Never read `args.project_ref` anywhere else.
 *
 * ─── One grammar per identifier kind, shared with execute ───────────────
 *
 * Every argument that lands in a URL path, a query string, a host, a header
 * or the SQL text the plugin writes is read by `readIdentifiers(tool, args)`
 * (and `tableSchemas` for `list_tables`), with the grammar of its kind
 * (`identifiers.ts`). `execute.ts` reads them through the same function and
 * builds its request from the answer, never from `args`.
 *
 * ─── execute_sql is read-only, and reads two kinds of schema ────────────
 *
 * Risk-model spec §7.2 #2 : `execute_sql` is strictly read-only. The
 * classifier only ever emits R slices ; `execute.ts` enforces it by calling
 * the Management API read-only endpoint, where Postgres refuses any mutation.
 *
 * Which read is decided by `query-sql.ts`, from what the SQL names :
 * `schema[any].row[bulk].R` always, plus `schema[managed].row[bulk].R` when
 * the query names a schema Supabase manages (`auth`, `vault`, `storage`…) or
 * cannot be read with confidence. `managed` is a literal marker like `bulk` :
 * the catalog entry `supabase.read-managed-schemas` names it, and no argument
 * of a tool can spell it into a slice.
 *
 * ─── apply_migration and write_sql : one slice per write class, fail closed ─
 *
 * A migration is arbitrary SQL. `migration-sql.ts` reads it against an
 * allow-list of statement shapes : the schema write is always emitted, plus
 * `row[bulk].W`, `policy[any].W`, `db-role[any].W`, `extension[any].W` for
 * the classes the recognised statements take. As soon as one statement is
 * not recognised (dynamic SQL, function body, CTE, unknown command…) every
 * class is emitted, so the mission needs all of them. A query that is not a
 * non-empty string is denied.
 *
 * `write_sql` reads its SQL with the same reader : the same slices, except that
 * SQL made only of row writes (INSERT, UPDATE, DELETE, TRUNCATE, with BEGIN /
 * COMMIT around them) emits no schema write, so it needs the bulk row write alone.
 */

import { type ClassifyOutcome, type Resource } from '@vaubaan/plugin-sdk';

import { type SupabasePlane, type Args, TOOLS, readSupabaseCall } from './call.ts';
import { TOOL } from './identity.ts';

/** Tool → plane, for a UI that filters tools and risks per plane. */
export const SUPABASE_TOOL_PLANES: Readonly<Record<string, SupabasePlane>> = Object.fromEntries(
  Object.entries(TOOLS).map(([name, d]) => [name, d.plane]),
);

/** Every tool the classifier knows ; equal to the declared tool list (asserted in tests). */
/** Every tool the classifier places : `list_projects` ahead of the table, which resolves a project first. */
export const SUPABASE_CLASSIFIED_TOOLS: readonly string[] = [
  TOOL.listProjects,
  ...Object.keys(TOOLS),
];

export function classifySupabase(
  tool: string,
  args: Args,
  resources: readonly Resource[],
): ClassifyOutcome {
  const read = readSupabaseCall(tool, args, resources);
  return 'denied' in read ? read : { slices: read.slices };
}
