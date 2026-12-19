/**
 * Migration 0072 (bells; ADR a-bell-per-account-and-user-rings-any-user-answers; P761) on a
 * store of the migration before it: the bell is lit for every user notified today — the
 * validators named who are still active users, or every user when none of them is — the
 * validators' table is gone, and the dry run says so in numbers (handbook migration-dry-run).
 * A 0072 that lights nobody's bell on a narrowed account is STOPPED.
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
  loadMigrations,
  runMigrations,
  type Migration,
} from '../../../src/server/store/migrate';

const NOW = '2026-12-18T12:00:00.000Z';
const BEFORE_0072 = () => loadMigrations().filter((m) => m.version < 72);
/** Up to the bells only: a later migration must not change what this test reads. */
const UP_TO_0072 = () => loadMigrations().filter((m) => m.version <= 72);

/**
 * a-narrow: validators named, Ines alone. a-gone-named: the one named was deactivated, so
 * every active user. a-open: none named. Names the report must never show.
 */
const SEED = `
  INSERT INTO users (id, identity_key, email, status, created_at, removed_at) VALUES
    ('u-ines', 'k-ines', 'ines@orbit.test', 'active', '${NOW}', NULL),
    ('u-joan', 'k-joan', 'joan@orbit.test', 'active', '${NOW}', NULL),
    ('u-kofi', 'k-kofi', 'kofi@orbit.test', 'active', '${NOW}', NULL),
    ('u-lea', 'k-lea', 'lea@orbit.test', 'removed', '${NOW}', '${NOW}');
  INSERT INTO accounts (id, service, display_name, status, metadata_json, created_at, updated_at)
  VALUES
    ('a-narrow', 'github', 'Narrow Orbit', 'active', NULL, '${NOW}', '${NOW}'),
    ('a-gone-named', 'fly', 'Gone Orbit', 'active', NULL, '${NOW}', '${NOW}'),
    ('a-open', 'vercel', 'Open Orbit', 'active', NULL, '${NOW}', '${NOW}');
  INSERT INTO account_users (account_id, user_id, added_at) VALUES
    ('a-narrow', 'u-ines', '${NOW}'), ('a-narrow', 'u-joan', '${NOW}'),
    ('a-narrow', 'u-kofi', '${NOW}'),
    ('a-gone-named', 'u-joan', '${NOW}'), ('a-gone-named', 'u-lea', '${NOW}'),
    ('a-open', 'u-kofi', '${NOW}'), ('a-open', 'u-ines', '${NOW}');
  INSERT INTO account_validators (account_id, principal_kind, user_id, group_id) VALUES
    ('a-narrow', 'user', 'u-ines', NULL), ('a-gone-named', 'user', 'u-lea', NULL);
`;

/** 0072 as a careless edit would leave it: every bell off where validators were named. */
function silencingNarrowed(): Migration[] {
  return UP_TO_0072().map((m) => {
    if (m.version !== 72) return m;
    const sql = m.sql.replace(/AND user_id NOT IN \([^;]*\);/, ';');
    expect(sql).not.toBe(m.sql);
    return { ...m, sql, checksum: checksumOf(sql), foreignKeysOff: declaresForeignKeysOff(sql) };
  });
}

describe('migration 0072: bells', () => {
  let dir: string;
  let path: string;
  let out: string;
  const io = { stdout: (t: string) => void (out += t), stderr: () => undefined, uid: 1000 };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'account-bells-migration-'));
    path = join(dir, 'store.sqlite');
    const db = openDb({ path });
    runMigrations(db, BEFORE_0072(), new ManualClock());
    db.exec(SEED);
    db.close();
    out = '';
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('lights the bell of every user notified today, and drops the validators', () => {
    const db = openDb({ path });
    runMigrations(db, UP_TO_0072(), new ManualClock());
    const bells = db
      .prepare('SELECT account_id, user_id, bell FROM account_users ORDER BY account_id, user_id')
      .all();
    const table = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'account_validators'`,
      )
      .all();
    db.close();
    expect(bells).toEqual([
      { account_id: 'a-gone-named', user_id: 'u-joan', bell: 1 },
      { account_id: 'a-gone-named', user_id: 'u-lea', bell: 1 },
      { account_id: 'a-narrow', user_id: 'u-ines', bell: 1 },
      { account_id: 'a-narrow', user_id: 'u-joan', bell: 0 },
      { account_id: 'a-narrow', user_id: 'u-kofi', bell: 0 },
      { account_id: 'a-open', user_id: 'u-ines', bell: 1 },
      { account_id: 'a-open', user_id: 'u-kofi', bell: 1 },
    ]);
    expect(table).toEqual([]);
  });

  it('dry run: the same users rung as notified, no account silent, may go on', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => new Date(NOW),
      migrations: UP_TO_0072(),
    });
    expect(code).toBe(EXIT_OK);
    expect(out).toContain(
      [
        '## 0072_account_bells',
        '  before account and user pairs rung: 4',
        '  before accounts with validators named: 2',
        '  after  account and user pairs rung: 4',
        '  after  accounts with a user and no bell lit: 0',
      ].join('\n'),
    );
    expect(out).toContain('Verdict: may go on.');
    for (const secret of ['orbit', 'Orbit', 'u-ines', 'a-narrow']) {
      expect(out).not.toContain(secret);
    }
  });

  it('dry run: a 0072 that silences a narrowed account is STOPPED, in numbers', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => new Date(NOW),
      migrations: silencingNarrowed(),
    });
    expect(code).toBe(EXIT_STOPPED);
    expect(out).toContain(
      '0072_account_bells: 4 account and user pairs notified before, 3 rung after: each bell must be lit for exactly the users notified today.',
    );
    expect(out).toContain('0072_account_bells: 1 accounts with a user are left with no bell lit.');
  });
});
