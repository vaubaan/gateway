/**
 * The migration dry run (`migration-dry-run.mjs`; intent "Rehearse a release's migrations on a
 * copy of my store"; handbook migration-dry-run). It applies the pending migrations to a private
 * copy, prints each migration's counts before and after, and is STOPPED (exit 65) when a
 * migration fails or its report finds a reason not to go on. The given file is never written,
 * no row value reaches the report, and root is refused.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  EXIT_NO_INPUT,
  EXIT_NO_PERMISSION,
  EXIT_OK,
  EXIT_STOPPED,
  runMigrationDryRunCli,
} from '../../../src/server/migration-dry-run/cli';
import { valueOf, type MigrationReport } from '../../../src/server/migration-dry-run/reports';
import { ManualClock } from '../../../src/server/store/clock';
import { openDb } from '../../../src/server/store/db';
import {
  checksumOf,
  declaresForeignKeysOff,
  loadMigrations,
  runMigrations,
  type Migration,
} from '../../../src/server/store/migrate';

const NOW = new Date('2026-12-17T12:00:00.000Z');

const migration = (version: number, name: string, sql: string): Migration => ({
  version,
  name,
  sql,
  checksum: checksumOf(sql),
  foreignKeysOff: declaresForeignKeysOff(sql),
});

/** A store at 0001: people and the doors they hold, under names the report must never show. */
const FIRST = migration(
  1,
  'people',
  `CREATE TABLE people (id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL) STRICT;
   CREATE TABLE doors (id TEXT NOT NULL PRIMARY KEY,
     person_id TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE) STRICT;
   INSERT INTO people VALUES ('p-zebulon', 'Zebulon'), ('p-xanthe', 'Xanthe');
   INSERT INTO doors VALUES ('d-vault', 'p-zebulon'), ('d-garden', 'p-xanthe');`,
);
/** Rebuilds the referenced `people` without its name: the doors must stay. */
const REBUILD = migration(
  2,
  'people_without_names',
  `-- migrate: foreign-keys-off
   CREATE TABLE people_new (id TEXT NOT NULL PRIMARY KEY) STRICT;
   INSERT INTO people_new SELECT id FROM people;
   DROP TABLE people;
   ALTER TABLE people_new RENAME TO people;`,
);
const GRANT_ALL = migration(
  3,
  'everyone_everywhere',
  `INSERT INTO doors SELECT 'd-' || p.id || '-' || d.id, p.id FROM people p, doors d
   WHERE d.person_id <> p.id;`,
);
const BROKEN = migration(3, 'broken', `INSERT INTO doors VALUES ('d-ghost', 'p-nobody');`);
/** Creates `keys`, one per door: the table the next migration of the same release changes. */
const KEYS = migration(
  2,
  'keys',
  `CREATE TABLE keys (door_id TEXT NOT NULL PRIMARY KEY REFERENCES doors (id)) STRICT;
   INSERT INTO keys SELECT id FROM doors;`,
);
/** Copies every key: its report reads `keys`, which only `KEYS` made. */
const COPIES = migration(
  3,
  'key_copies',
  `ALTER TABLE keys ADD COLUMN copies INTEGER NOT NULL DEFAULT 2;`,
);
const keysReport = (version: number): MigrationReport => ({
  version,
  before: (count) => [{ label: 'keys', value: count('SELECT COUNT(*) AS n FROM keys') }],
  after: (count) => [
    { label: 'keys', value: count('SELECT COUNT(*) AS n FROM keys') },
    {
      label: 'copies',
      value: count(
        `SELECT COALESCE(SUM(copies), 0) AS n FROM keys
         WHERE EXISTS (SELECT 1 FROM pragma_table_info('keys') WHERE name = 'copies')`,
      ),
    },
  ],
  stopped: () => [],
});

const doors = (count: (sql: string) => number) => [
  { label: 'doors', value: count('SELECT COUNT(*) AS n FROM doors') },
];
const reportOf = (version: number): MigrationReport => ({
  version,
  before: doors,
  after: doors,
  stopped: (before, after) =>
    valueOf(after, 'doors') > valueOf(before, 'doors')
      ? [
          `a person holds a door they did not hold (${valueOf(before, 'doors')} → ${valueOf(after, 'doors')})`,
        ]
      : [],
});

describe('migration-dry-run.mjs', () => {
  let dir: string;
  let path: string;
  let out: string;
  let err: string;
  const io = (uid: number | null = 1000) => ({
    stdout: (t: string) => {
      out += t;
    },
    stderr: (t: string) => {
      err += t;
    },
    uid,
  });
  const digest = () => createHash('sha256').update(readFileSync(path)).digest('hex');

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dry-run-test-'));
    path = join(dir, 'store.sqlite');
    const db = openDb({ path });
    runMigrations(db, [FIRST], new ManualClock());
    db.close();
    out = '';
    err = '';
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('applies the pending migrations to a copy and prints each report before and after', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io(), {
      now: () => NOW,
      migrations: [FIRST, REBUILD],
      reports: [reportOf(2)],
    });
    expect(err).toBe('');
    expect(code).toBe(EXIT_OK);
    expect(out).toContain('Schema 1 → 2');
    expect(out).toContain('## 0002_people_without_names');
    // The rebuild with foreign keys off kept every door.
    expect(out).toContain('  before doors: 2\n  after  doors: 2');
    expect(out).toContain('Verdict: may go on.');
  });

  it('counts each report around its own migration: one reads a table an earlier one of the release made', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io(), {
      now: () => NOW,
      migrations: [FIRST, KEYS, COPIES],
      reports: [reportOf(2), keysReport(3)],
    });
    expect(err).toBe('');
    expect(code).toBe(EXIT_OK);
    expect(out).toContain('Schema 1 → 3');
    // 0003's before is read once 0002 made `keys`, before 0003 ran.
    expect(out).toContain(
      '## 0003_key_copies\n  before keys: 2\n  after  keys: 2\n  after  copies: 4',
    );
    expect(out).toContain('## 0002_keys\n  before doors: 2\n  after  doors: 2');
    expect(out).toContain('Verdict: may go on.');
  });

  it('is STOPPED when a report finds an access widened', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io(), {
      now: () => NOW,
      migrations: [FIRST, REBUILD, GRANT_ALL],
      reports: [reportOf(3)],
    });
    expect(code).toBe(EXIT_STOPPED);
    expect(out).toContain('## 0002_people_without_names\n  applied (no report)');
    expect(out).toContain(
      'Verdict: STOPPED\n  - 0003_everyone_everywhere: a person holds a door they did not hold (2 → 4)',
    );
  });

  it('is STOPPED when a migration fails, naming it and withholding what SQLite said', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io(), {
      now: () => NOW,
      migrations: [FIRST, REBUILD, BROKEN],
      reports: [],
    });
    expect(code).toBe(EXIT_STOPPED);
    expect(out).toContain('Schema 1 → 2');
    expect(out).toMatch(/0003_broken failed: SQLITE_CONSTRAINT_FOREIGNKEY \(details withheld\)/);
  });

  it('prints numbers only and never writes the given store, nor anything beside it', async () => {
    const before = digest();
    // Opening a WAL store, even read-only, leaves SQLite's own `-wal` and `-shm` beside it.
    const files = () =>
      readdirSync(dir)
        .filter((f) => !/-(wal|shm)$/.test(f))
        .sort();
    const listed = files();
    await runMigrationDryRunCli(['--db', path], io(), {
      now: () => NOW,
      migrations: [FIRST, REBUILD, GRANT_ALL],
      reports: [reportOf(2), reportOf(3)],
    });
    for (const secret of ['Zebulon', 'Xanthe', 'p-zebulon', 'd-vault', 'd-garden']) {
      expect(out).not.toContain(secret);
    }
    expect(digest()).toBe(before);
    expect(files()).toEqual(listed);
  });

  it('runs this image’s own migrations: a store already at its schema has nothing pending', async () => {
    const db = openDb({ path: join(dir, 'current.sqlite') });
    runMigrations(db, loadMigrations(), new ManualClock());
    db.close();
    const code = await runMigrationDryRunCli(['--db', join(dir, 'current.sqlite')], io(), {
      now: () => NOW,
    });
    expect(code).toBe(EXIT_OK);
    expect(out).toContain('No migration pending');
  });

  it('refuses to run as root', async () => {
    expect(await runMigrationDryRunCli(['--db', path], io(0))).toBe(EXIT_NO_PERMISSION);
    expect(err).toMatch(/refusing to run as root/);
  });

  it('says so when there is no store at the path', async () => {
    expect(await runMigrationDryRunCli(['--db', join(dir, 'missing.sqlite')], io())).toBe(
      EXIT_NO_INPUT,
    );
    expect(err).toMatch(/no store at/);
  });
});
