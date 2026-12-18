/**
 * Migration 0067 — the resource tree starts at root (ADR
 * a-plugin-declares-its-resource-tree-from-root; handbook labels-migration, step 1).
 *
 * It runs on production stores: on a store populated at 0066, every row of every label table
 * and every mission's picks are the same after it, the built-in `*account` reads `*root` (same
 * id), and `labels.level` is there, NULL everywhere.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { populateBeforeTree as populate } from '../../support/store/tree-store.ts';

const TABLES = [
  'labels',
  'label_rules',
  'label_rule_conditions',
  'label_rights',
  'mission_labels',
  'mission_label_counters',
  'mission_open_left_out',
  'mission_accounts',
  'account_resources',
] as const;

const counts = (db: StoreDb) =>
  Object.fromEntries(
    TABLES.map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]),
  );
const picks = (db: StoreDb) =>
  db.prepare('SELECT mission_id, account_id, label_id FROM mission_labels ORDER BY 1, 2, 3').all();
const held = (db: StoreDb) =>
  db
    .prepare('SELECT mission_id, account_id, label_id FROM mission_held_labels ORDER BY 1, 2, 3')
    .all();

describe('migration 0067 on a populated store', () => {
  const clock = new ManualClock();
  let db: StoreDb;
  // Migration 0067 on the stores of its time: 0073 requires what the start after it writes.
  const shipped = loadMigrations().filter((m) => m.version < 73);

  beforeEach(() => {
    db = openDb({ path: MEMORY_PATH });
    runMigrations(
      db,
      shipped.filter((m) => m.version < 67),
      clock,
    );
    populate(db);
  });
  afterEach(() => {
    db.close();
  });

  it('keeps every row and every pick, and renames the built-in "account" to "root"', () => {
    const before = { counts: counts(db), picks: picks(db), held: held(db) };
    const rights = db.prepare('SELECT * FROM label_rights ORDER BY 1, 2').all();

    runMigrations(
      db,
      shipped.filter((m) => m.version <= 67),
      clock,
    );

    expect(counts(db)).toEqual(before.counts);
    expect(picks(db)).toEqual(before.picks);
    expect(held(db)).toEqual(before.held);
    expect(db.prepare('SELECT * FROM label_rights ORDER BY 1, 2').all()).toEqual(rights);
    expect(db.prepare('SELECT id, name, builtin, level FROM labels ORDER BY id').all()).toEqual([
      { id: 'acc-gh-account', name: '*root', builtin: 'account', level: null },
      { id: 'acc-gh-open', name: '*open', builtin: 'open', level: null },
      { id: 'acc-gh-prod', name: 'prod', builtin: null, level: null },
      { id: 'acc-sb-account', name: '*root', builtin: 'account', level: null },
      { id: 'acc-sb-open', name: '*open', builtin: 'open', level: null },
      { id: 'acc-sb-prod', name: 'prod', builtin: null, level: null },
    ]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('refuses an empty level', () => {
    runMigrations(db, shipped, clock);
    expect(() => db.prepare("UPDATE labels SET level = '' WHERE id = 'acc-sb-prod'").run()).toThrow(
      /CHECK/,
    );
  });
});
