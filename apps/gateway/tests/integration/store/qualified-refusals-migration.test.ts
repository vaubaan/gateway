/**
 * Migration 0053 — a permission refusal recorded before 0048 names the unqualified risk
 * 0048 wrote (`supabase[prod].auth.user-write-one` → `supabase.auth.user-write-one`).
 * The store at schema 52 is written in SQL, 0048 applied at MIGRATED_AT, then migrated up to
 * 0076 (0077 drops the refusals); each test is one default the migration lists.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';

const AT = '2026-12-08T08:55:00.000Z';
const MIGRATED_AT = '2026-12-08T08:58:00.000Z';
const LATER = '2026-12-08T08:59:00.000Z';
const NOW = '2026-12-08T09:00:00.000Z';
const EXPIRES = '2026-12-08T09:10:00.000Z';

type Value = string | number | null;

/** A store at 0052 with refusals recorded before and after 0048, upgraded to 0076: its image. */
function image(): Buffer {
  const db = openDb({ path: MEMORY_PATH });
  try {
    const migrations = loadMigrations();
    runMigrations(
      db,
      migrations.filter((m) => m.version < 53),
      new ManualClock(MIGRATED_AT),
    );
    const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
    run(
      `INSERT INTO users (id, identity_key, subject, email, status, created_at)
       VALUES ('ada', 'k-ada', 's-ada', 'ada@x', 'active', ?)`,
      AT,
    );
    const mission = (accountId: string, service: string) => {
      const id = `m-${accountId}`;
      run(
        `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status,
           created_at, updated_at)
         VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?)`,
        accountId,
        service,
        accountId,
        AT,
        AT,
      );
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
      run(
        `INSERT INTO mission_holdings (id, mission_id, account_id, position) VALUES (?, ?, ?, 1)`,
        `h-${accountId}`,
        id,
        accountId,
      );
      run(
        `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, kind,
           holder_user_id, created_by, created_at)
         VALUES (?, ?, ?, 'x', 'argon2id', 'active', 'member', 'ada', 'ada', ?)`,
        `t-${accountId}`,
        id,
        `p-${accountId}`,
        AT,
      );
    };
    const refusal = (id: string, accountId: string, risks: string[], at = AT) => {
      run(
        `INSERT INTO permission_refusals (id, mission_id, token_id, holder, tool, fingerprint,
           risk_ids_json, created_at, expires_at)
         VALUES (?, ?, ?, 'member:ada', 'tool', ?, ?, ?, ?)`,
        id,
        `m-${accountId}`,
        `t-${accountId}`,
        `fp-${id}`,
        JSON.stringify([...risks].sort()),
        at,
        EXPIRES,
      );
      for (const risk of risks)
        run(
          `INSERT INTO permission_refusal_lines (refusal_id, holding_id, risk_id) VALUES (?, ?, ?)`,
          id,
          `h-${accountId}`,
          risk,
        );
    };

    mission('supa', 'supabase');
    refusal('r-supa', 'supa', [
      'supabase.read-data',
      'supabase[prod].auth.user-write-one',
      'supabase[staging].auth.user-write-one',
    ]);
    refusal('r-join', 'supa', ['supabase[prod].migration-write']);
    // A permission request opened before 0048: 0048 rewrote its lines, not its key.
    run(
      `INSERT INTO requests (id, mission_id, kind, state, risk_id, tool, fingerprint, created_at,
         expires_at, risk_ids_json)
       VALUES ('q-open', 'm-supa', 'permission', 'open', 'supabase[prod].migration-write', 'tool',
         'fp-r-join', ?, ?, '["supabase[prod].migration-write"]')`,
      AT,
      EXPIRES,
    );
    run(
      `INSERT INTO request_lines (request_id, holding_id, risk_id)
       VALUES ('q-open', 'h-supa', 'supabase.migration-write')`,
    );
    run(
      `INSERT INTO permission_requests (request_id, holder, token_id, reason, risk_set)
       VALUES ('q-open', 'member:ada', 't-supa', 'to migrate', ?)`,
      JSON.stringify([['h-supa', 'supabase[prod].migration-write']]),
    );

    mission('fly', 'fly');
    refusal('r-fly', 'fly', ['fly[staging].deploy']);
    mission('vercel', 'vercel');
    refusal('r-vercel', 'vercel', ['vercel[prod].deploy']);
    // Recorded before 0048, moved by 0052 onto a correspondents' label.
    mission('gm', 'gmail');
    refusal('r-gmail', 'gm', ['gmail[unlabelled].send-to']);
    // Recorded since 0048: the label of today qualifying it stays.
    mission('depot', 'depot');
    refusal('r-since', 'depot', ['depot[staging].write'], LATER);

    // Up to the last schema that holds the refusals: 0077 drops them (one request of five sorts).
    runMigrations(
      db,
      migrations.filter((m) => m.version < 77),
      new ManualClock(NOW),
    );
    return db.serialize();
  } finally {
    db.close();
  }
}

describe('migration 0053: refusals recorded before 0048 name its unqualified risks', () => {
  let bytes: Buffer;
  let store: StoreDb | null = null;

  beforeAll(() => {
    bytes = image();
  });
  afterEach(() => {
    store?.close();
    store = null;
  });

  function upgraded(): StoreDb {
    store = openDb({ path: MEMORY_PATH, image: bytes });
    return store;
  }
  const refusalOf = (s: StoreDb, id: string) => ({
    risks: s
      .prepare<[string], { risk_ids_json: string }>(
        'SELECT risk_ids_json FROM permission_refusals WHERE id = ?',
      )
      .get(id)?.risk_ids_json,
    lines: s
      .prepare<[string], { risk_id: string }>(
        'SELECT risk_id FROM permission_refusal_lines WHERE refusal_id = ? ORDER BY risk_id',
      )
      .all(id)
      .map((l) => l.risk_id),
  });

  it('writes a Supabase line unqualified, two that fall together as one', () => {
    expect(refusalOf(upgraded(), 'r-supa')).toEqual({
      risks: '["supabase.auth.user-write-one","supabase.read-data"]',
      lines: ['supabase.auth.user-write-one', 'supabase.read-data'],
    });
  });

  it('writes every service 0048 did, and keeps a service label that qualifies', () => {
    const s = upgraded();
    expect(refusalOf(s, 'r-fly')).toEqual({ risks: '["fly.deploy"]', lines: ['fly.deploy'] });
    expect(refusalOf(s, 'r-vercel')).toEqual({
      risks: '["vercel[prod].deploy"]',
      lines: ['vercel[prod].deploy'],
    });
  });

  it("keeps a Gmail line on its correspondents' label", () => {
    expect(refusalOf(upgraded(), 'r-gmail')).toEqual({
      risks: '["gmail[unlabelled].send-to"]',
      lines: ['gmail[unlabelled].send-to'],
    });
  });

  it('leaves a refusal recorded since 0048 alone', () => {
    expect(refusalOf(upgraded(), 'r-since')).toEqual({
      risks: '["depot[staging].write"]',
      lines: ['depot[staging].write'],
    });
  });
});
