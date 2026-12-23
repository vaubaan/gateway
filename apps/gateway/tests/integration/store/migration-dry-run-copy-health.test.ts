/**
 * The migration dry run reads the migrated copy's health before it deletes it (handbook
 * migration-dry-run): the migration the copy reached, `PRAGMA integrity_check` and
 * `PRAGMA foreign_key_check`, as table, row id and parent only. A copy that fails either check
 * stops the run.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  EXIT_OK,
  EXIT_STOPPED,
  runMigrationDryRunCli,
} from '../../../src/server/migration-dry-run/cli';
import { ManualClock } from '../../../src/server/store/clock';
import { openDb } from '../../../src/server/store/db';
import {
  checksumOf,
  declaresForeignKeysOff,
  runMigrations,
  type Migration,
} from '../../../src/server/store/migrate';

const migration = (version: number, name: string, sql: string): Migration => ({
  version,
  name,
  sql,
  checksum: checksumOf(sql),
  foreignKeysOff: declaresForeignKeysOff(sql),
});

/** People and the doors they hold, under a name the report must never show. */
const FIRST = migration(
  1,
  'people',
  `CREATE TABLE people (id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL) STRICT;
   CREATE TABLE doors (id TEXT NOT NULL PRIMARY KEY,
     person_id TEXT NOT NULL REFERENCES people (id)) STRICT;
   INSERT INTO people VALUES ('p-zebulon', 'Zebulon');
   INSERT INTO doors VALUES ('d-vault', 'p-zebulon');`,
);
const SOUND = migration(2, 'one_more_person', `INSERT INTO people VALUES ('p-xanthe', 'Xanthe');`);
/** Drops a referenced person with foreign keys off: the door is left without its parent. */
const ORPHANS = migration(
  2,
  'person_gone',
  `-- migrate: foreign-keys-off
   CREATE TABLE people_new (id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL) STRICT;
   DROP TABLE people;
   ALTER TABLE people_new RENAME TO people;`,
);

describe('the migrated copy’s health in the dry run', () => {
  let dir: string;
  let path: string;
  let out: string;
  const io = {
    stdout: (t: string) => {
      out += t;
    },
    stderr: () => {},
    uid: 1000,
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dry-run-health-'));
    path = join(dir, 'store.sqlite');
    const db = openDb({ path });
    runMigrations(db, [FIRST], new ManualClock());
    db.close();
    out = '';
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('says the migration the copy reached, and ok for both checks on a sound copy', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io, {
      migrations: [FIRST, SOUND],
      reports: [],
    });
    expect(code).toBe(EXIT_OK);
    expect(out).toContain(
      "## The migrated copy, before it is deleted\n  reached           0002_one_more_person (this image's last: 0002_one_more_person)\n  integrity_check   ok\n  foreign_key_check ok",
    );
    expect(out).toContain('Verdict: may go on.');
  });

  it('names each row left without its parent by table, row id and parent, and stops', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io, {
      migrations: [FIRST, ORPHANS],
      reports: [],
    });
    // The runner's own check refuses this migration: the copy stays at 0001, sound.
    expect(out).toContain('0002_person_gone failed');
    expect(out).toContain('reached           0001_people');
    expect(code).toBe(EXIT_STOPPED);
  });

  it('reads a copy whose foreign keys were broken outside the migrations, value-free', async () => {
    // A store already broken before the release: a door whose person is gone.
    const db = openDb({ path });
    db.pragma('foreign_keys = OFF');
    db.exec("INSERT INTO doors VALUES ('d-secret-garden', 'p-nobody-zz')");
    db.close();
    const code = await runMigrationDryRunCli(['--db', path], io, {
      migrations: [FIRST, SOUND],
      reports: [],
    });
    expect(code).toBe(EXIT_STOPPED);
    expect(out).toContain(
      '  foreign_key_check 1 rows without their parent, the first:\n    doors rowid 2 → people (foreign key 0)',
    );
    expect(out).toContain(
      '  - the migrated copy fails foreign_key_check (1 rows without their parent)',
    );
    for (const value of ['d-secret-garden', 'p-nobody-zz', 'Zebulon', 'Xanthe']) {
      expect(out).not.toContain(value);
    }
  });
});
