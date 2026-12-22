/**
 * Migration 0083 is the generator's output from its frozen inputs, byte for byte (Refacto,
 * 2026-12-21): the file a gateway applied never moves, and nothing in it is written by hand.
 * Regenerate with `npx tsx scripts/write-migration-0083.ts write` in `apps/gateway`.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { migrationSql } from './migration-text';
import { readFrozenInputs } from './inputs';

const MIGRATION = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../migrations/0083_rights_to_sdk6.sql',
);

describe('migration 0083', () => {
  it('is what the generator writes from the frozen copy of its inputs', () => {
    expect(readFileSync(MIGRATION, 'utf8')).toBe(migrationSql(readFrozenInputs()));
  });
});
