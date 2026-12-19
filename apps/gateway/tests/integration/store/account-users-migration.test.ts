/**
 * Migration 0070 (account users; ADR an-account-has-users-all-equals-and-without-user-is-derived)
 * on a store of the last release before it: each account's users are exactly the people who held
 * it — its owner, its owner group's members, whoever an active share reached, directly or
 * through a group — a deactivated person keeps their rows, and the dry run says so in numbers
 * (handbook migration-dry-run). A 0070 that lost a share's people is STOPPED.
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

const NOW = '2026-12-17T12:00:00.000Z';
const BEFORE_0070 = () => loadMigrations().filter((m) => m.version < 70);
const UP_TO_0070 = () => loadMigrations().filter((m) => m.version <= 70);

/** The store at the last release before 0070, under names the report must never show. */
const SEED = `
  INSERT INTO users (id, identity_key, email, status, created_at, removed_at) VALUES
    ('u-ines', 'k-ines', 'ines@zephyr.test', 'active', '${NOW}', NULL),
    ('u-joan', 'k-joan', 'joan@zephyr.test', 'active', '${NOW}', NULL),
    ('u-kofi', 'k-kofi', 'kofi@zephyr.test', 'active', '${NOW}', NULL),
    ('u-lea', 'k-lea', 'lea@zephyr.test', 'removed', '${NOW}', '${NOW}'),
    ('u-mo', 'k-mo', 'mo@zephyr.test', 'active', '${NOW}', NULL);
  INSERT INTO groups (id, name, source, created_at) VALUES
    ('g-ops', 'quasar-ops', 'local', '${NOW}'), ('g-fin', 'quasar-fin', 'local', '${NOW}');
  INSERT INTO group_members (group_id, user_id, added_at) VALUES
    ('g-ops', 'u-kofi', '${NOW}'), ('g-ops', 'u-lea', '${NOW}'), ('g-fin', 'u-mo', '${NOW}');
  INSERT INTO accounts (id, service, owner_kind, owner_user_id, owner_group_id, display_name,
      status, metadata_json, created_at, updated_at) VALUES
    ('a-gh', 'github', 'user', 'u-ines', NULL, 'Gh Zephyr', 'active', NULL, '${NOW}', '${NOW}'),
    ('a-fly', 'fly', 'group', NULL, 'g-ops', 'Fly Zephyr', 'active', NULL, '${NOW}', '${NOW}'),
    ('a-stripe', 'stripe', 'user', 'u-lea', NULL, 'Stripe Zephyr', 'active', NULL, '${NOW}', '${NOW}'),
    ('a-old', 'supabase', 'group', NULL, 'g-ops', 'Old Zephyr', 'unowned', NULL, '${NOW}', '${NOW}'),
    ('a-solo', 'vercel', 'user', 'u-lea', NULL, 'Solo Zephyr', 'active', NULL, '${NOW}', '${NOW}'),
    ('a-host', 'vaubaan', 'user', 'u-ines', NULL, 'Vaubaan', 'active',
      '{"credential_kind":"host"}', '${NOW}', '${NOW}'),
    ('a-gone', 'github', 'user', 'u-joan', NULL, 'Gone Zephyr', 'revoked', NULL, '${NOW}', '${NOW}');
  INSERT INTO shares (id, account_id, target_kind, target_user_id, target_group_id, status,
      created_by_user_id, created_at) VALUES
    ('s-1', 'a-gh', 'user', 'u-joan', NULL, 'active', 'u-ines', '${NOW}'),
    ('s-2', 'a-gh', 'user', 'u-kofi', NULL, 'revoked', 'u-ines', '${NOW}'),
    ('s-3', 'a-stripe', 'group', NULL, 'g-fin', 'active', 'u-lea', '${NOW}');
  INSERT INTO account_validators (account_id, principal_kind, user_id, group_id) VALUES
    ('a-fly', 'group', NULL, 'g-ops');
`;

/** 0070 as a careless edit would leave it: the people a group share reached are forgotten. */
function withoutGroupShares(): Migration[] {
  return loadMigrations().map((m) => {
    if (m.version !== 70) return m;
    const sql = m.sql.replace(/INSERT OR IGNORE INTO account_users[^;]*target_kind = 'group';/, '');
    expect(sql).not.toBe(m.sql);
    return { ...m, sql, checksum: checksumOf(sql), foreignKeysOff: declaresForeignKeysOff(sql) };
  });
}

describe('migration 0070: account users', () => {
  let dir: string;
  let path: string;
  let out: string;
  const io = { stdout: (t: string) => void (out += t), stderr: () => undefined, uid: 1000 };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'account-users-migration-'));
    path = join(dir, 'store.sqlite');
    const db = openDb({ path });
    runMigrations(db, BEFORE_0070(), new ManualClock());
    db.exec(SEED);
    db.close();
    out = '';
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('gives each account exactly the people who held it, and keeps the deactivated', () => {
    const db = openDb({ path });
    runMigrations(db, UP_TO_0070(), new ManualClock());
    const users = db
      .prepare('SELECT account_id, user_id FROM account_users ORDER BY account_id, user_id')
      .all();
    const validators = db.prepare('SELECT principal_kind, user_id FROM account_validators').all();
    const statuses = db.prepare('SELECT id, status FROM accounts ORDER BY id').all();
    const fk = db.prepare('PRAGMA foreign_key_check').all();
    db.close();
    expect(users).toEqual([
      { account_id: 'a-fly', user_id: 'u-kofi' },
      { account_id: 'a-fly', user_id: 'u-lea' },
      { account_id: 'a-gh', user_id: 'u-ines' },
      { account_id: 'a-gh', user_id: 'u-joan' },
      { account_id: 'a-gone', user_id: 'u-joan' },
      { account_id: 'a-host', user_id: 'u-ines' },
      { account_id: 'a-old', user_id: 'u-kofi' },
      { account_id: 'a-old', user_id: 'u-lea' },
      { account_id: 'a-solo', user_id: 'u-lea' },
      { account_id: 'a-stripe', user_id: 'u-lea' },
      { account_id: 'a-stripe', user_id: 'u-mo' },
    ]);
    // A group named as validator is its members.
    expect(validators).toEqual([
      { principal_kind: 'user', user_id: 'u-kofi' },
      { principal_kind: 'user', user_id: 'u-lea' },
    ]);
    // `unowned` is gone: whether a user is left is read, never stored.
    expect(statuses).toContainEqual({ id: 'a-old', status: 'active' });
    expect(fk).toEqual([]);
  });

  it('dry run: the same pairs before and after, one account left without user, may go on', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io, { now: () => new Date(NOW) });
    expect(code).toBe(EXIT_OK);
    expect(out).toContain(
      [
        '## 0070_account_users',
        '  before account and person pairs: 11',
        '  before accounts an active person holds: 4',
        '  before accounts unowned: 1',
        '  before active shares: 2',
        '  before validators named by group: 1',
        '  after  account and person pairs: 11',
        '  after  accounts an active person holds: 4',
        '  after  accounts without user: 1',
      ].join('\n'),
    );
    expect(out).toContain('Verdict: may go on.');
    for (const secret of ['zephyr', 'Zephyr', 'quasar', 'u-ines', 'a-gh']) {
      expect(out).not.toContain(secret);
    }
  });

  it('dry run: a 0070 that forgets a group share’s people is STOPPED, in numbers', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => new Date(NOW),
      migrations: withoutGroupShares(),
    });
    expect(code).toBe(EXIT_STOPPED);
    expect(out).toContain(
      '0070_account_users: 11 account and person pairs before, 10 after: each account must have exactly the people who held it as users.',
    );
    expect(out).toContain(
      '0070_account_users: 1 accounts an active person held are left without user by the move.',
    );
  });
});
