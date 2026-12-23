/**
 * The schemas Supabase manages inside a project database, as the two SQL readers see them
 * (`query-sql.ts` for `execute_sql`, `migration-sql.ts` for `apply_migration` / `write_sql`).
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2 ; handbook : docs/handbook/services/supabase.md.
 */

/**
 * What a service-managed schema is to a reader of free-form SQL :
 *
 *   - `sensitive`  it holds what Supabase keeps for itself — identities,
 *                  sessions, secrets, storage internals, queued requests. A
 *                  query that names it touches `supabase.read-managed-schemas`.
 *   - `inspection` it describes the database (catalogs, installed extension
 *                  objects, the GraphQL surface). Reading it is schema
 *                  inspection, an ordinary read.
 *
 * In both cases a table-level statement of a migration that targets the
 * schema is not an application write (`migration-sql.ts`).
 */
export type ManagedSchemaKind = 'sensitive' | 'inspection';

export interface ManagedSchema {
  readonly name: string;
  readonly kind: ManagedSchemaKind;
  readonly holds: string;
}

/**
 * The schemas Supabase creates and owns in every project database — the one
 * list both SQL readers use. A schema absent from it is the application's.
 */
export const SUPABASE_MANAGED_SCHEMAS: readonly ManagedSchema[] = [
  {
    name: 'auth',
    kind: 'sensitive',
    holds: 'GoTrue : users, identities, sessions, refresh tokens, MFA factors.',
  },
  { name: 'vault', kind: 'sensitive', holds: 'Supabase Vault : secrets and their decrypted view.' },
  {
    name: 'storage',
    kind: 'sensitive',
    holds: 'Storage internals : buckets, object rows, uploads.',
  },
  { name: 'pgsodium', kind: 'sensitive', holds: 'Encryption keys of pgsodium.' },
  { name: 'pgsodium_masks', kind: 'sensitive', holds: 'Decrypted views of pgsodium.' },
  {
    name: 'net',
    kind: 'sensitive',
    holds: 'pg_net : queued HTTP requests and responses, headers.',
  },
  { name: 'cron', kind: 'sensitive', holds: 'pg_cron : scheduled commands and their runs.' },
  { name: 'realtime', kind: 'sensitive', holds: 'Realtime : messages and subscriptions.' },
  {
    name: 'pgbouncer',
    kind: 'sensitive',
    holds: 'Pooler authentication lookup (password hashes).',
  },
  { name: 'extensions', kind: 'inspection', holds: 'Objects of the installed extensions.' },
  { name: 'graphql', kind: 'inspection', holds: 'pg_graphql internals.' },
  { name: 'graphql_public', kind: 'inspection', holds: 'The GraphQL entry point.' },
  { name: 'information_schema', kind: 'inspection', holds: 'The SQL-standard catalog views.' },
  { name: 'pg_catalog', kind: 'inspection', holds: 'The PostgreSQL system catalogs.' },
];

/**
 * Name prefixes Supabase and PostgreSQL reserve : `pg_` (system schemas),
 * `supabase_` (`supabase_migrations`, `supabase_functions`) and `_`
 * (`_realtime`, `_analytics`, `_supavisor`). A schema carrying one is managed.
 */
export const SUPABASE_MANAGED_SCHEMA_PREFIXES: readonly string[] = ['pg_', 'supabase_', '_'];

/**
 * The reserved prefixes whose schemas are sensitive to read. `pg_` is
 * narrowed to the two families of system schemas that hold data
 * (`pg_toast…` : the out-of-line values of every table ; `pg_temp…` : other
 * sessions' temporary tables) : PostgreSQL has no other `pg_` schema than
 * these and `pg_catalog`, while a query commonly qualifies a column with a
 * catalog name (`pg_class.relname`).
 */
export const SUPABASE_SENSITIVE_SCHEMA_PREFIXES: readonly string[] = [
  'pg_toast',
  'pg_temp',
  'supabase_',
  '_',
];

/**
 * Relations of the inspection schemas that hold more than a description of
 * the database : password hashes, foreign-server credentials, the text of
 * other sessions' queries, samples of column values, large objects, server
 * files and settings. They resolve without a schema qualifier, so a SQL
 * reader looks for the bare name.
 */
export const SUPABASE_SENSITIVE_CATALOG_RELATIONS: readonly string[] = [
  'pg_authid',
  'pg_shadow',
  'pg_user_mapping',
  'pg_user_mappings',
  'pg_largeobject',
  'pg_statistic',
  'pg_statistic_ext_data',
  'pg_stats',
  'pg_stats_ext',
  'pg_stats_ext_exprs',
  'pg_stat_activity',
  'pg_stat_statements',
  'pg_stat_replication',
  'pg_stat_subscription',
  'pg_subscription',
  'pg_replication_slots',
  'pg_file_settings',
  'pg_hba_file_rules',
  'pg_ident_file_mappings',
  'pg_settings',
  'pg_prepared_statements',
  'pg_cursors',
];

const MANAGED_BY_NAME: ReadonlyMap<string, ManagedSchema> = new Map(
  SUPABASE_MANAGED_SCHEMAS.map((schema) => [schema.name, schema]),
);

/** Is `schema` one Supabase or PostgreSQL manages (listed, or carrying a reserved prefix) ? */
export function isManagedSchema(schema: string): boolean {
  return (
    MANAGED_BY_NAME.has(schema) ||
    SUPABASE_MANAGED_SCHEMA_PREFIXES.some((prefix) => schema.startsWith(prefix))
  );
}

/** Is `schema` a managed schema whose content is more than a description of the database ? */
export function isSensitiveSchema(schema: string): boolean {
  const listed = MANAGED_BY_NAME.get(schema);
  if (listed !== undefined) return listed.kind === 'sensitive';
  return SUPABASE_SENSITIVE_SCHEMA_PREFIXES.some((prefix) => schema.startsWith(prefix));
}
