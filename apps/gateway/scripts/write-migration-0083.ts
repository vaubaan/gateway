/**
 * Migration 0083, the one migration of rights of the release (lot 7 step 9):
 *
 *   tsx scripts/write-migration-0083.ts freeze   copies the plugins' inputs today into
 *                                                migrations/inputs/0083/inputs.json
 *   tsx scripts/write-migration-0083.ts write    writes migrations/0083_rights_to_sdk6.sql
 *                                                from that frozen copy alone
 *
 * Once a gateway applied 0083, neither may change its text (`migration-0083-generated.test.ts`
 * regenerates it from the frozen copy and requires the same bytes).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { format, resolveConfig } from 'prettier';

import { migrationSql } from '../src/server/migration-0083/migration-text';
import { FROZEN_INPUTS, readFrozenInputs } from '../src/server/migration-0083/inputs';
import { liveInputs } from '../src/server/migration-0083/live-inputs';

export const MIGRATION_0083 = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../migrations/0083_rights_to_sdk6.sql',
);

const command = process.argv[2];
if (command === 'freeze') {
  mkdirSync(dirname(FROZEN_INPUTS), { recursive: true });
  const options = (await resolveConfig(FROZEN_INPUTS)) ?? {};
  writeFileSync(
    FROZEN_INPUTS,
    await format(JSON.stringify(await liveInputs()), { ...options, filepath: FROZEN_INPUTS }),
  );
  process.stdout.write(`wrote ${FROZEN_INPUTS}\n`);
} else if (command === 'write') {
  writeFileSync(MIGRATION_0083, migrationSql(readFrozenInputs()));
  process.stdout.write(`wrote ${MIGRATION_0083}\n`);
} else {
  process.stderr.write('usage: write-migration-0083.ts freeze|write\n');
  process.exit(2);
}
