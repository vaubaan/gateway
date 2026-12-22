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

export function migrationsDirBefore(version: number): string {
  const dir = mkdtempSync(join(tmpdir(), `migrations-before-${version}-`));
  for (const file of readdirSync(DEFAULT_MIGRATIONS_DIR)) {
    if (/^\d{4}_.*\.sql$/.test(file) && Number(file.slice(0, 4)) < version) {
      copyFileSync(join(DEFAULT_MIGRATIONS_DIR, file), join(dir, file));
    }
  }
  return dir;
}
