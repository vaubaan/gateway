/**
 * Migration 0073 — every label holds one resource type, and each type has Unsorted (risk model
 * §4.7; handbook labels-migration, "Unsorted, the label of what no rule places").
 *
 * On a store as the release before left it (its start folded "open" into root and wrote every
 * label's type), the rebuild keeps every label's id and every row that points at one; root is
 * stored as 'root'; one Unsorted label per account and type appears. On a store that start did
 * not reach, it stops by the guard's name and applies nothing.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { populateBeforeTree } from '../../support/store/tree-store.ts';

const CHILDREN = [
  'label_rules',
  'label_rule_conditions',
  'label_rights',
  'mission_labels',
] as const;

const rows = (db: StoreDb, sql: string) => db.prepare(sql).all();
const childRows = (db: StoreDb) =>
  Object.fromEntries(CHILDREN.map((t) => [t, rows(db, `SELECT * FROM ${t} ORDER BY 1, 2, 3`)]));
const version = (db: StoreDb) =>
  (db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number }).v;

describe('migration 0073 on a store the release before started', () => {
  const clock = new ManualClock();
  const shipped = loadMigrations();
  let db: StoreDb;

  beforeEach(() => {
    db = openDb({ path: MEMORY_PATH });
    runMigrations(
      db,
      shipped.filter((m) => m.version < 67),
      clock,
    );
    populateBeforeTree(db);
    runMigrations(
      db,
      shipped.filter((m) => m.version < 73),
      clock,
    );
    // What the start of the release before wrote: "open" folded into root, every type.
    db.exec(`
      DELETE FROM mission_open_left_out;
      DELETE FROM labels WHERE builtin = 'open';
      UPDATE labels SET level = 'root' WHERE builtin = 'account';
      UPDATE labels SET level = 'project' WHERE id = 'acc-sb-prod';
      UPDATE labels SET level = 'branch' WHERE id = 'acc-gh-prod';
      UPDATE account_resources SET level = 'project' WHERE id = 'r-1';
    `);
  });
  afterEach(() => {
    db.close();
  });

  // Up to 0073 only: a later one reshapes the rows compared here (0078 drops `label_rules.future`).
  const migrate = () =>
    runMigrations(
      db,
      shipped.filter((m) => m.version <= 73),
      clock,
    );

  it('keeps every label id and every row pointing at one; root is stored as root', () => {
    const before = {
      children: childRows(db),
      labels: rows(db, 'SELECT id, account_id, name, level FROM labels ORDER BY id'),
    };
    migrate();
    expect(childRows(db)).toEqual(before.children);
    expect(
      rows(
        db,
        "SELECT id, account_id, name, level FROM labels WHERE builtin IS NOT 'unsorted' ORDER BY id",
      ),
    ).toEqual(before.labels);
    expect(rows(db, "SELECT id FROM labels WHERE builtin = 'root' ORDER BY id")).toEqual([
      { id: 'acc-gh-account' },
      { id: 'acc-sb-account' },
    ]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('adds one Unsorted label per account and type, with no right and no pick', () => {
    migrate();
    expect(
      rows(
        db,
        "SELECT account_id, name, level FROM labels WHERE builtin = 'unsorted' ORDER BY account_id",
      ),
    ).toEqual([
      { account_id: 'acc-gh', name: '*unsorted:branch', level: 'branch' },
      { account_id: 'acc-sb', name: '*unsorted:project', level: 'project' },
    ]);
    const unsorted = "SELECT id FROM labels WHERE builtin = 'unsorted'";
    expect(rows(db, `SELECT * FROM label_rights WHERE label_id IN (${unsorted})`)).toEqual([]);
    expect(rows(db, `SELECT * FROM mission_labels WHERE label_id IN (${unsorted})`)).toEqual([]);
  });

  it('refuses from then on a label without a type, a second root, or "open"', () => {
    migrate();
    const insert = (id: string, name: string, builtin: string | null, level: string | null) => () =>
      db
        .prepare(
          'INSERT INTO labels (id, account_id, name, builtin, level, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(id, 'acc-sb', name, builtin, level, 'now');
    expect(insert('x1', 'no type', null, null)).toThrow(/NOT NULL/);
    expect(insert('x2', '*root2', 'root', 'root')).toThrow(/UNIQUE/);
    expect(insert('x3', '*open', 'open', 'root')).toThrow(/CHECK/);
    expect(insert('x4', '*unsorted:project', 'unsorted', 'project')).toThrow(/UNIQUE/);
  });

  it('stops by its guard on a label without a type, and applies nothing', () => {
    db.exec("UPDATE labels SET level = NULL WHERE id = 'acc-gh-prod'");
    expect(migrate).toThrow(/every_label_has_a_type__start_v2_0_0_alpha_52_first/);
    expect(version(db)).toBeLessThan(73);
    expect(rows(db, "SELECT builtin FROM labels WHERE id = 'acc-sb-account'")).toEqual([
      { builtin: 'account' },
    ]);
  });

  it('stops by its guard on an "open" row the start did not fold', () => {
    db.exec(
      "INSERT INTO labels (id, account_id, name, builtin, created_at) VALUES ('acc-sb-open', 'acc-sb', '*open', 'open', 'now')",
    );
    expect(migrate).toThrow(/no_open_label_left/);
    expect(version(db)).toBeLessThan(73);
  });
});
