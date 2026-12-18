/**
 * Migration 0075 — a mission lasts until it is revoked (intent "Keep a mission until it is
 * revoked"; decision D3). A mission that had ended before the release, stored `expired` or
 * `active` past its end, is revoked, closed at its end: no migration widens an access. A running
 * mission keeps running, its end dropped. The dry run counts the missions running before and
 * after; one lost or one revived STOPs it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dryRun } from '../../../src/server/migration-dry-run/cli.ts';
import { MIGRATION_REPORTS, valueOf } from '../../../src/server/migration-dry-run/reports.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';

const MISSIONS_UNTIL_REVOKED = 75;
const AT = '2026-12-01T08:00:00.000Z';
/** Ends far from the real clock: the migration reads `now` from SQLite. */
const PAST = '2020-01-01T00:00:00.000Z';
const FUTURE = '2099-01-01T00:00:00.000Z';

const rows = (db: StoreDb, sql: string) => db.prepare(sql).all();

describe('migration 0075: a mission lasts until it is revoked', () => {
  const clock = new ManualClock();
  const shipped = loadMigrations();
  let db: StoreDb;

  const mission = (id: string, status: string, expiresAt: string | null, closedAt = null) =>
    db
      .prepare(
        `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, expires_at,
           closed_at, created_at, updated_at) VALUES (?, ?, 'ada', ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, id, status, AT, expiresAt, closedAt, AT, AT);

  beforeEach(() => {
    db = openDb({ path: MEMORY_PATH });
    runMigrations(
      db,
      shipped.filter((m) => m.version < MISSIONS_UNTIL_REVOKED),
      clock,
    );
    db.prepare(
      `INSERT INTO users (id, subject, identity_key, email, status, created_at)
       VALUES ('ada', 's', 'k', 'ada@x', 'active', ?)`,
    ).run(AT);
    mission('m-forever', 'active', null);
    mission('m-later', 'active', FUTURE);
    mission('m-past', 'active', PAST);
    mission('m-expired', 'expired', PAST);
    mission('m-revoked', 'revoked', null);
  });
  afterEach(() => {
    db.close();
  });

  const migrate = () => runMigrations(db, shipped, clock);

  it('keeps every running mission active and revokes each that had ended, closed at its end', () => {
    migrate();
    const after = rows(db, 'SELECT id, status, closed_at FROM missions ORDER BY id') as {
      id: string;
      status: string;
      closed_at: string | null;
    }[];
    expect(after.map((m) => [m.id, m.status])).toEqual([
      ['m-expired', 'revoked'],
      ['m-forever', 'active'],
      ['m-later', 'active'],
      ['m-past', 'revoked'],
      ['m-revoked', 'revoked'],
    ]);
    expect(after.find((m) => m.id === 'm-past')!.closed_at).toBe(PAST);
    expect(after.find((m) => m.id === 'm-forever')!.closed_at).toBeNull();
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('drops the end of a mission and refuses any status but active or revoked', () => {
    migrate();
    const columns = (rows(db, 'PRAGMA table_info(missions)') as { name: string }[]).map(
      (c) => c.name,
    );
    expect(columns).not.toContain('expires_at');
    expect(() =>
      db.prepare("UPDATE missions SET status = 'expired' WHERE id = 'm-forever'").run(),
    ).toThrow(/CHECK/);
  });

  it('in a dry run, counts the missions running before and after, none lost, none revived', () => {
    const outcome = dryRun(db, shipped, MIGRATION_REPORTS);
    expect(outcome.stopped).toEqual([]);
    const section = outcome.sections.find((s) => s.label.startsWith('0075'))!;
    expect(valueOf(section.before, 'missions running')).toBe(2);
    expect(valueOf(section.before, 'missions ended')).toBe(2);
    expect(valueOf(section.before, 'missions running whose end is dropped')).toBe(1);
    expect(valueOf(section.after, 'missions running')).toBe(2);
    expect(valueOf(section.after, 'missions revoked')).toBe(3);
    expect(section.stopped).toEqual([]);
  });
});
