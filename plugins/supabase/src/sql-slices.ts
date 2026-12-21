/**
 * The slices of the SQL tools that write : `apply_migration` and `write_sql`
 * (ADR free-sql-writes-read-by-the-migration-reader). Pure ; the reading itself
 * is `migration-sql.ts`.
 */
import type { Slice } from '@vaubaan/plugin-sdk';

import { readMigrationSql, type MigrationWriteClass } from './migration-sql.ts';
import { i, n, project, slice, UNNAMED } from './slice-helpers.ts';

// ─── apply_migration : one slice per write class ───────────────────────────

/** The slice of each write class a migration may take on top of the schema write. */
function migrationClassSlice(cls: MigrationWriteClass, ref: string): Slice {
  switch (cls) {
    case 'bulk-row':
      return slice(
        [...project(ref), n('schema'), UNNAMED, n('table'), UNNAMED, n('row'), i('bulk')],
        'W',
      );
    case 'policy':
      return slice([...project(ref), n('policy'), UNNAMED], 'W');
    case 'db-role':
      return slice([...project(ref), n('db-role'), UNNAMED], 'W');
    case 'extension':
      return slice([...project(ref), n('extension'), UNNAMED], 'W');
  }
}

/**
 * The schema write, plus one slice per class the SQL takes — every class
 * when a statement is not recognised (`readMigrationSql` fails closed).
 */
export function migrationSlices(query: string, ref: string): Slice[] {
  const schemaWrite = slice([...project(ref), n('schema'), UNNAMED, n('table'), UNNAMED], 'W');
  return [
    schemaWrite,
    ...readMigrationSql(query).classes.map((cls) => migrationClassSlice(cls, ref)),
  ];
}

/**
 * `write_sql` : the slices of a migration, without the schema write when the SQL
 * only writes rows (`rowsOnly`). Unrecognised SQL is every class plus the schema
 * write, as for a migration (ADR free-sql-writes-read-by-the-migration-reader).
 */
export function writeSqlSlices(query: string, ref: string): Slice[] {
  const reading = readMigrationSql(query);
  const classes = reading.classes.map((cls) => migrationClassSlice(cls, ref));
  if (reading.rowsOnly) return classes;
  const schemaWrite = slice([...project(ref), n('schema'), UNNAMED, n('table'), UNNAMED], 'W');
  return [schemaWrite, ...classes];
}
