/**
 * The schema migrations before a version, in a folder of their own, for a test that opens a
 * store (`openStore({ migrationsDir })`) as a release before that version left it.
 *
 * Migration 0083 moves the rights of every SDK 6 plugin out of the 5.x tables (`account_labels`,
 * `mission_holdings.label_id`): a test that reads what an earlier migration wrote there reads it
 * before 0083, until step 17 removes those tables and the tests with them.
 */
import { copyFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DEFAULT_MIGRATIONS_DIR } from '../../../src/server/store/migrate.ts';

/** The first migration that empties the 5.x label tables of the SDK 6 plugins. */
export const RIGHTS_TO_SDK6 = 83;

/**
 * The migrations after 0083 that only add a column or a table the store prepares a statement on
 * when it opens: a store opened before 0083 needs them all the same. 0084:
 * `audit.resource_name`; 0086: the `upload_links` table.
 */
export const ADDITIVE_AFTER_RIGHTS: readonly number[] = [84, 86];

export function migrationsDirBefore(
  version: number,
  /**
   * Later migrations kept all the same: those that only add a column the store's code reads
   * when it opens (`ADDITIVE_AFTER_RIGHTS`), so the store opens on the older schema.
   */
  andAfter: readonly number[] = [],
): string {
  const dir = mkdtempSync(join(tmpdir(), `migrations-before-${version}-`));
  for (const file of readdirSync(DEFAULT_MIGRATIONS_DIR)) {
    const at = Number(file.slice(0, 4));
    if (/^\d{4}_.*\.sql$/.test(file) && (at < version || andAfter.includes(at))) {
      copyFileSync(join(DEFAULT_MIGRATIONS_DIR, file), join(dir, file));
    }
  }
  return dir;
}
