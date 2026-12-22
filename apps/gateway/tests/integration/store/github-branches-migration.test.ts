/**
 * Migration 0050 — a GitHub account is one repository and a mission holds its branches
 * (intent scope-a-mission-with-my-own-labels, "Label and grant each service at its own
 * level"). The store at schema 49 is written in SQL, as a running instance left it; each
 * test is one default the CHANGELOG lists.
 */
import { describe, expect, it } from 'vitest';

import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { RIGHTS_TO_SDK6 } from '../../support/store/migrations-before.ts';

const AT = '2026-12-01T08:00:00.000Z';

type Db = ReturnType<typeof openDb>;

/** A store at 0049, then the upgrade: the database to read. */
function upgraded(): Db {
  const db = openDb({ path: MEMORY_PATH });
  const migrations = loadMigrations();
  runMigrations(
    db,
    migrations.filter((m) => m.version < 50),
    new ManualClock(),
  );
  const run = (sql: string, ...params: (string | number | null)[]) =>
    db.prepare(sql).run(...params);
  run(
    `INSERT INTO users (id, identity_key, subject, email, status, created_at)
     VALUES ('ada', 'k-ada', 's-ada', 'ada@x', 'active', ?)`,
    AT,
  );
  const account = (id: string, service: string, repository: string | null) =>
    run(
      `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status,
         created_at, updated_at, metadata_json)
       VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?, ?)`,
      id,
      service,
      id,
      AT,
      AT,
      repository === null ? null : JSON.stringify({ fields: { repository } }),
    );
  const item = (id: string, accountId: string, ref: string) =>
    run(
      `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at,
         first_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      accountId,
      ref,
      ref,
      AT,
      AT,
    );
  const label = (id: string, accountId: string, name: string, pattern: string | null) =>
    run(
      `INSERT INTO account_labels (id, account_id, level, name, kind, pattern, pattern_on, created_at)
       VALUES (?, ?, 'repo', ?, 'user', ?, ?, ?)`,
      id,
      accountId,
      name,
      pattern,
      pattern === null ? null : 'identifier',
      AT,
    );
  const mission = (id: string, accountId: string) => {
    run(
      `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, period_seconds,
         created_at, updated_at)
       VALUES (?, ?, 'ada', 'active', ?, 86400, ?, ?)`,
      id,
      id,
      AT,
      AT,
      AT,
    );
    run('INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)', id, accountId);
  };
  const holding = (id: string, missionId: string, accountId: string, labelId: string | null) =>
    run(
      `INSERT INTO mission_holdings (id, mission_id, account_id, position, label_id)
       VALUES (?, ?, ?, 1, ?)`,
      id,
      missionId,
      accountId,
      labelId,
    );

  // One repository, named on the form: a label by pattern it matches, one by hand it
  // carries, one it does not carry; a label "web" already taken by the owner.
  account('gh', 'github', 'acme/Web.Site');
  item('gh-repo', 'gh', 'acme/Web.Site');
  label('l-acme', 'gh', 'acme', 'acme/*');
  label('l-other', 'gh', 'other', 'zeta/*');
  label('l-hand', 'gh', 'hand', null);
  label('l-taken', 'gh', 'web-site', null);
  run("INSERT INTO account_label_items (label_id, resource_id) VALUES ('l-hand', 'gh-repo')");
  mission('m-named', 'gh');
  holding('h-named', 'm-named', 'gh', null);
  run(
    `INSERT INTO mission_resources (mission_id, account_id, resource_id, holding_id, source)
     VALUES ('m-named', 'gh', 'gh-repo', 'h-named', 'issuance')`,
  );
  mission('m-label', 'gh');
  holding('h-label', 'm-label', 'gh', 'l-acme');

  // Connected before the form named the repository: several, kept, not served.
  account('old', 'github', null);
  item('old-a', 'old', 'acme/a');
  item('old-b', 'old', 'acme/b');
  mission('m-old', 'old');
  holding('h-old', 'm-old', 'old', null);
  run(
    `INSERT INTO mission_resources (mission_id, account_id, resource_id, holding_id, source)
     VALUES ('m-old', 'old', 'old-a', 'h-old', 'issuance')`,
  );

  // Read as it left them, in the 5.x tables 0083 empties for the SDK 6 plugins.
  runMigrations(
    db,
    migrations.filter((m) => m.version < RIGHTS_TO_SDK6),
    new ManualClock(),
  );
  return db;
}

const rows = <T>(db: Db, sql: string, ...params: string[]): T[] =>
  db.prepare(sql).all(...params) as T[];

describe('migration 0050: GitHub granted by branch', () => {
  it('drops the repository row of an account that names its repository, and keeps the others', () => {
    const db = upgraded();
    try {
      expect(rows(db, 'SELECT id FROM account_resources ORDER BY id')).toEqual([
        { id: 'old-a' },
        { id: 'old-b' },
      ]);
    } finally {
      db.close();
    }
  });

  it("moves the owner's labels to the branch level: a label the repository carried goes to every branch", () => {
    const db = upgraded();
    try {
      const labels = rows<{ name: string; level: string; pattern: string | null }>(
        db,
        "SELECT name, level, pattern FROM account_labels WHERE account_id = 'gh' ORDER BY name",
      );
      expect(labels).toEqual([
        { name: 'acme', level: 'branch', pattern: '*' },
        { name: 'hand', level: 'branch', pattern: '*' },
        { name: 'other', level: 'branch', pattern: null },
        { name: 'web-site', level: 'branch', pattern: null },
        { name: 'web-site-all', level: 'branch', pattern: '*' },
      ]);
    } finally {
      db.close();
    }
  });

  it('a holding that named the repository holds every branch, now and later; a held label stays', () => {
    const db = upgraded();
    try {
      const held = rows<{ id: string; name: string | null }>(
        db,
        `SELECT h.id, l.name FROM mission_holdings h LEFT JOIN account_labels l ON l.id = h.label_id
         ORDER BY h.id`,
      );
      expect(held).toEqual([
        { id: 'h-label', name: 'acme' },
        { id: 'h-named', name: 'web-site-all' },
        { id: 'h-old', name: null },
      ]);
      expect(rows(db, 'SELECT resource_id FROM mission_resources')).toEqual([
        { resource_id: 'old-a' },
      ]);
    } finally {
      db.close();
    }
  });
});
