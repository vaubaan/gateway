/**
 * Migration 0069 — `mission_label_counters` goes (ideal-model lot 1). Its dry run, the image's
 * real migrations through `migration-dry-run.mjs` on a store left at 0066 with one row in the
 * table: the report counts the row before, finds no table after, and never stops the release.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TYPED_LABELS_VERSION } from '../../../src/server/migrate-labels/cli';
import { EXIT_OK, runMigrationDryRunCli } from '../../../src/server/migration-dry-run/cli';
import { ManualClock } from '../../../src/server/store/clock';
import { openDb } from '../../../src/server/store/db';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate';
import { populateBeforeTree } from '../../support/store/tree-store';

describe('migration 0069, rehearsed on a copy', () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dry-run-0069-'));
    path = join(dir, 'store.sqlite');
    const db = openDb({ path });
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version < 67),
      new ManualClock(),
    );
    populateBeforeTree(db); // one row in mission_label_counters
    db.close();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('counts the rows it drops, finds the table gone, and lets the release go on', async () => {
    let out = '';
    let err = '';
    const code = await runMigrationDryRunCli(
      ['--db', path],
      { stdout: (t) => (out += t), stderr: (t) => (err += t), uid: 1000 },
      {
        now: () => new Date('2026-12-18T09:00:00.000Z'),
        // The release's migrations up to typed labels: past them, a store that never started on
        // v2.0.0-alpha.52 stops by 0073's guards (handbook gateway-release-and-migration).
        migrations: loadMigrations().filter((m) => m.version < TYPED_LABELS_VERSION),
      },
    );
    expect(err).toBe('');
    expect(code).toBe(EXIT_OK);
    expect(out).toContain('## 0069_drop_mission_label_counters');
    expect(out).toContain('before rows in mission_label_counters (read by nothing, dropped): 1');
    expect(out).toContain('after  mission_label_counters tables left: 0');
    expect(out).toContain('Verdict: may go on.');
  });
});
