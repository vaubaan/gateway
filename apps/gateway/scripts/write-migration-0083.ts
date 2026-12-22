/**
 * Migration 0083, the one migration of rights of the release (lot 7 step 9):
 *
 *   tsx scripts/write-migration-0083.ts write    writes migrations/0083_rights_to_sdk6.sql
 *                                                from its frozen inputs alone
 *                                                (migrations/inputs/0083/inputs.json)
 *
 * The frozen inputs are the migration's only source since the plugins' porting tables went
 * (lot 7 step 17b). Once a gateway applied 0083, its text never changes
 * (`migration-0083/generated.test.ts` regenerates it from the frozen copy and requires the same
 * bytes).
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { migrationSql } from '../src/server/migration-0083/migration-text';
import { readFrozenInputs } from '../src/server/migration-0083/inputs';

export const MIGRATION_0083 = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../migrations/0083_rights_to_sdk6.sql',
);

const command = process.argv[2];
if (command === 'write') {
  writeFileSync(MIGRATION_0083, migrationSql(readFrozenInputs()));
  process.stdout.write(`wrote ${MIGRATION_0083}\n`);
} else {
  process.stderr.write('usage: write-migration-0083.ts write\n');
  process.exit(2);
}
