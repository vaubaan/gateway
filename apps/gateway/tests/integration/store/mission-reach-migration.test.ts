/**
 * Migration 0071 (mission reach and named tokens; ADR
 * a-mission-is-reached-through-its-accounts-and-a-token-is-a-name) on a store at 0070: the active
 * tokens of a mission nobody reaches are revoked, every other key keeps working under a name — a
 * member's key is "key of <email>", " (2)" on a collision — the holders of yeses and requests
 * name tokens, and `mission_members` is gone. The dry run says so in numbers (handbook
 * migration-dry-run); a 0071 that loses a working key is STOPPED.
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
const LATER = '2026-12-19T12:00:00.000Z';
const BEFORE_0071 = () => loadMigrations().filter((m) => m.version < 71);
/** Up to 0071 only: the test stays independent of later migrations. */
const UP_TO_0071 = () => loadMigrations().filter((m) => m.version <= 71);

/**
 * The store at 0070, under names the report must never show.
 *
 *   m-dev      on a-gh (Ines, Joan) and a-fly (Ines): reached by Ines. Keys: Ines's, Joan's
 *              (a member, not a user of a-fly), a machine key "CI", a machine key that already
 *              carries the name Joan's key takes, and Joan's old rotated key
 *   m-lost     on a-solo, whose only user (Lea) is deactivated: nobody reaches it. One key
 *   m-bare     holds no account: left alone (its creator reaches it)
 */
const SEED = `
  INSERT INTO users (id, identity_key, email, status, created_at, removed_at) VALUES
    ('u-ines', 'k-ines', 'ines@zephyr.test', 'active', '${NOW}', NULL),
    ('u-joan', 'k-joan', 'joan@zephyr.test', 'active', '${NOW}', NULL),
    ('u-lea', 'k-lea', 'lea@zephyr.test', 'removed', '${NOW}', '${NOW}');
  INSERT INTO accounts (id, service, display_name, status, created_at, updated_at) VALUES
    ('a-gh', 'github', 'Gh Zephyr', 'active', '${NOW}', '${NOW}'),
    ('a-fly', 'fly', 'Fly Zephyr', 'active', '${NOW}', '${NOW}'),
    ('a-solo', 'vercel', 'Solo Zephyr', 'active', '${NOW}', '${NOW}');
  INSERT INTO account_users (account_id, user_id, added_at) VALUES
    ('a-gh', 'u-ines', '${NOW}'), ('a-gh', 'u-joan', '${NOW}'), ('a-fly', 'u-ines', '${NOW}'),
    ('a-solo', 'u-lea', '${NOW}');
  INSERT INTO missions (id, name, creator_user_id, status, period_anchor, created_at, updated_at)
  VALUES
    ('m-dev', 'Quasar dev', 'u-ines', 'active', '${NOW}', '${NOW}', '${NOW}'),
    ('m-lost', 'Quasar lost', 'u-lea', 'active', '${NOW}', '${NOW}', '${NOW}'),
    ('m-bare', 'Quasar bare', 'u-joan', 'active', '${NOW}', '${NOW}', '${NOW}');
  INSERT INTO mission_accounts (mission_id, account_id) VALUES
    ('m-dev', 'a-gh'), ('m-dev', 'a-fly'), ('m-lost', 'a-solo');
  INSERT INTO mission_members (mission_id, user_id, added_by, added_at) VALUES
    ('m-dev', 'u-joan', 'u-ines', '${NOW}');
  INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, kind,
      holder_user_id, name, created_by, created_at, retired_at) VALUES
    ('t-ines', 'm-dev', 'p-ines', 'h', 'sha256', 'active', 'member', 'u-ines', NULL, 'u-ines',
      '${NOW}', NULL),
    ('t-joan-old', 'm-dev', 'p-joan-old', 'h', 'sha256', 'rotated', 'member', 'u-joan', NULL,
      'u-joan', '${NOW}', '${NOW}'),
    ('t-joan', 'm-dev', 'p-joan', 'h', 'sha256', 'active', 'member', 'u-joan', NULL, 'u-joan',
      '${LATER}', NULL),
    ('t-ci', 'm-dev', 'p-ci', 'h', 'sha256', 'active', 'named', NULL, 'CI', 'u-ines', '${NOW}',
      NULL),
    ('t-clash', 'm-dev', 'p-clash', 'h', 'sha256', 'active', 'named', NULL,
      'key of joan@zephyr.test', 'u-ines', '${LATER}', NULL),
    ('t-lea', 'm-lost', 'p-lea', 'h', 'sha256', 'active', 'member', 'u-lea', NULL, 'u-lea',
      '${NOW}', NULL),
    ('t-bare', 'm-bare', 'p-bare', 'h', 'sha256', 'active', 'member', 'u-joan', NULL, 'u-joan',
      '${NOW}', NULL);
  INSERT INTO requests (id, mission_id, kind, state, risk_id, tool, fingerprint, created_at,
      expires_at) VALUES
    ('r-1', 'm-dev', 'approval', 'granted', 'github.push', 'push', 'f', '${NOW}', '${LATER}'),
    ('r-2', 'm-dev', 'approval', 'granted', 'github.push', 'push', 'f', '${NOW}', '${LATER}'),
    ('r-3', 'm-dev', 'permission', 'open', 'github.push', 'push', 'f', '${NOW}', '${LATER}');
  INSERT INTO approvals (id, mission_id, request_id, risk_id, fingerprint, created_at,
      expires_at, tool, holder) VALUES
    ('ap-joan', 'm-dev', 'r-1', 'github.push', 'f', '${NOW}', '${LATER}', 'push',
      'member:u-joan'),
    ('ap-ci', 'm-dev', 'r-2', 'github.push', 'f', '${NOW}', '${LATER}', 'push', 'named:CI');
  INSERT INTO permission_refusals (id, mission_id, token_id, holder, tool, fingerprint,
      risk_ids_json, created_at, expires_at, request_id) VALUES
    ('pr-1', 'm-dev', 't-joan-old', 'member:u-joan', 'push', 'f', '[]', '${NOW}', '${LATER}',
      'r-3');
  INSERT INTO permission_requests (request_id, holder, token_id, reason, risk_set) VALUES
    ('r-3', 'member:u-joan', 't-joan-old', 'to push', '[]');
`;

/** 0071 as a careless edit would leave it: the keys of the reached missions are revoked instead. */
function revokingTheReached(): Migration[] {
  return UP_TO_0071().map((m) => {
    if (m.version !== 71) return m;
    const sql = m.sql.replace(
      "WHERE status = 'active'\n  AND mission_id IN (",
      "WHERE status = 'active'\n  AND mission_id NOT IN (",
    );
    expect(sql).not.toBe(m.sql);
    return { ...m, sql, checksum: checksumOf(sql), foreignKeysOff: declaresForeignKeysOff(sql) };
  });
}

describe('migration 0071: mission reach and named tokens', () => {
  let dir: string;
  let path: string;
  let out: string;
  const io = { stdout: (t: string) => void (out += t), stderr: () => undefined, uid: 1000 };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mission-reach-migration-'));
    path = join(dir, 'store.sqlite');
    const db = openDb({ path });
    runMigrations(db, BEFORE_0071(), new ManualClock());
    db.exec(SEED);
    db.close();
    out = '';
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('names every token, keeps the keys of reached missions, revokes the others', () => {
    const db = openDb({ path });
    runMigrations(db, UP_TO_0071(), new ManualClock());
    const tokens = db
      .prepare('SELECT id, status, name, created_by FROM mission_tokens ORDER BY id')
      .all();
    const columns = db
      .prepare("SELECT name FROM pragma_table_info('mission_tokens')")
      .all()
      .map((c) => (c as { name: string }).name);
    const members = db
      .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'mission_members%'")
      .get();
    const fk = db.prepare('PRAGMA foreign_key_check').all();
    db.close();
    expect(tokens).toEqual([
      { id: 't-bare', status: 'active', name: 'key of joan@zephyr.test', created_by: 'u-joan' },
      { id: 't-ci', status: 'active', name: 'CI', created_by: 'u-ines' },
      { id: 't-clash', status: 'active', name: 'key of joan@zephyr.test', created_by: 'u-ines' },
      { id: 't-ines', status: 'active', name: 'key of ines@zephyr.test', created_by: 'u-ines' },
      // A member who is not a user of every account keeps a working key: the mission is reached.
      {
        id: 't-joan',
        status: 'active',
        name: 'key of joan@zephyr.test (2)',
        created_by: 'u-joan',
      },
      {
        id: 't-joan-old',
        status: 'rotated',
        name: 'key of joan@zephyr.test',
        created_by: 'u-joan',
      },
      { id: 't-lea', status: 'revoked', name: 'key of lea@zephyr.test', created_by: 'u-lea' },
    ]);
    expect(columns).not.toContain('kind');
    expect(columns).not.toContain('holder_user_id');
    expect(members).toEqual({ n: 0 });
    expect(fk).toEqual([]);
  });

  it('binds each yes and request to the name its token took', () => {
    const db = openDb({ path });
    runMigrations(db, UP_TO_0071(), new ManualClock());
    const approvals = db.prepare('SELECT id, holder FROM approvals ORDER BY id').all();
    const refusals = db.prepare('SELECT holder FROM permission_refusals').all();
    const requests = db.prepare('SELECT holder, token_id FROM permission_requests').all();
    db.close();
    expect(approvals).toEqual([
      { id: 'ap-ci', holder: 'CI' },
      { id: 'ap-joan', holder: 'key of joan@zephyr.test (2)' },
    ]);
    // Asked with a key since rotated: the name of Joan's working key answers it.
    expect(refusals).toEqual([{ holder: 'key of joan@zephyr.test (2)' }]);
    expect(requests).toEqual([{ holder: 'key of joan@zephyr.test (2)', token_id: 't-joan-old' }]);
  });

  it('a second active name of a mission is refused after it', () => {
    const db = openDb({ path });
    runMigrations(db, UP_TO_0071(), new ManualClock());
    expect(() =>
      db
        .prepare(
          `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, name,
             created_by, created_at) VALUES ('t-x', 'm-dev', 'p-x', 'h', 'sha256', 'active', 'CI',
             'u-ines', '${NOW}')`,
        )
        .run(),
    ).toThrow(/UNIQUE/);
    db.close();
  });

  it('dry run: one key of a mission nobody reaches revoked, every other kept, may go on', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => new Date(NOW),
      migrations: UP_TO_0071(),
    });
    expect(code).toBe(EXIT_OK);
    expect(out).toContain(
      [
        '## 0071_mission_reach_and_named_tokens',
        '  before active tokens: 6',
        '  before active tokens of missions nobody reaches: 1',
        '  before holders of yeses and requests in the old form: 4',
        '  before active member tokens: 4',
        '  after  active tokens: 5',
        '  after  active tokens of missions nobody reaches: 0',
        '  after  holders of yeses and requests in the old form: 0',
        '  after  active tokens named "key of …": 4',
      ].join('\n'),
    );
    expect(out).toContain('Verdict: may go on.');
    for (const secret of ['zephyr', 'Zephyr', 'Quasar', 'u-ines', 'a-gh', 'p-joan']) {
      expect(out).not.toContain(secret);
    }
  });

  it('dry run: a 0071 that revokes the keys of a reached mission is STOPPED, in numbers', async () => {
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => new Date(NOW),
      migrations: revokingTheReached(),
    });
    expect(code).toBe(EXIT_STOPPED);
    expect(out).toContain(
      '0071_mission_reach_and_named_tokens: 5 active tokens of reached missions before, 1 active tokens after: every key of a mission somebody reaches must keep working, and only those.',
    );
  });
});
