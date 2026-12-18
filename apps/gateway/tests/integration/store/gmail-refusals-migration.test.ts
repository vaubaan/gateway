/**
 * Migration 0052 — the stored permission refusals of Gmail name the permissions 0051
 * wrote on the correspondents' labels (intent scope-a-mission-with-my-own-labels, "Keep
 * my Gmail permissions through the change"). The store at schema 50 is written in SQL,
 * the zone ids in it as 0051 found them; each test is one default the CHANGELOG lists.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb } from '../../../src/server/store/db.ts';
import { openStore, SetCatalogIndex, type Store } from '../../../src/server/store/index.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { StubEncryptor } from '../../support/store/testing.ts';

const AT = '2026-12-08T08:55:00.000Z';
const NOW = '2026-12-08T09:00:00.000Z';
const EXPIRES = '2026-12-08T09:10:00.000Z';

type Value = string | number | null;

/** A store at 0050 with Gmail and GitHub refusals, upgraded to the end: its image. */
function image(): Buffer {
  const db = openDb({ path: MEMORY_PATH });
  try {
    const migrations = loadMigrations();
    runMigrations(
      db,
      migrations.filter((m) => m.version < 51),
      new ManualClock(),
    );
    const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
    run(
      `INSERT INTO users (id, identity_key, subject, email, status, created_at)
       VALUES ('ada', 'k-ada', 's-ada', 'ada@x', 'active', ?)`,
      AT,
    );
    const mission = (id: string, accountId: string, service: string) => {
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
    const refusal = (id: string, accountId: string, missionId: string, risks: string[]) => {
      run(
        `INSERT INTO permission_refusals (id, mission_id, token_id, holder, tool, fingerprint,
           risk_ids_json, created_at, expires_at)
         VALUES (?, ?, ?, 'member:ada', 'tool', ?, ?, ?, ?)`,
        id,
        missionId,
        `t-${accountId}`,
        `fp-${id}`,
        JSON.stringify([...risks].sort()),
        AT,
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

    // The mailbox's internal domain gives a label `internal`; no partner list, no `partners`.
    mission('m-gm', 'gm', 'gmail');
    run(
      `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at,
         first_seen_at, metadata_json)
       VALUES ('gm-box', 'gm', 'gm@mail', 'gm', ?, ?, ?)`,
      AT,
      AT,
      JSON.stringify({ internal_domains: ['myorg.com'] }),
    );
    refusal('r-mapped', 'gm', 'm-gm', ['gmail.send-to-zone-external', 'gmail.send-to-zone-self']);
    refusal('r-mixed', 'gm', 'm-gm', [
      'gmail.read-from-zone-unknown',
      'gmail.send-to-zone-allowlist',
    ]);
    refusal('r-empty', 'gm', 'm-gm', ['gmail.draft-to-zone-allowlist', 'gmail.draft-write']);
    refusal('r-join', 'gm', 'm-gm', ['gmail.send-to-zone-internal']);
    // A permission request already open on the same line, for the same call, under its zone id.
    run(
      `INSERT INTO requests (id, mission_id, kind, state, risk_id, tool, fingerprint, created_at,
         expires_at, risk_ids_json)
       VALUES ('q-open', 'm-gm', 'permission', 'open', 'gmail.send-to-zone-internal', 'tool',
         'fp-r-join', ?, ?, '["gmail.send-to-zone-internal"]')`,
      AT,
      EXPIRES,
    );
    run(
      `INSERT INTO request_lines (request_id, holding_id, risk_id)
       VALUES ('q-open', 'h-gm', 'gmail.send-to-zone-internal')`,
    );
    run(
      `INSERT INTO permission_requests (request_id, holder, token_id, reason, risk_set)
       VALUES ('q-open', 'member:ada', 't-gm', 'to write to the team', ?)`,
      JSON.stringify([['h-gm', 'gmail.send-to-zone-internal']]),
    );

    // Another service is left alone.
    mission('m-gh', 'gh', 'github');
    refusal('r-gh', 'gh', 'm-gh', ['github.repo-read']);

    runMigrations(db, migrations, new ManualClock());
    return db.serialize();
  } finally {
    db.close();
  }
}

describe('migration 0052: Gmail refusals on the correspondent labels', () => {
  let bytes: Buffer;
  let store: Store | null = null;

  beforeAll(() => {
    bytes = image();
  });
  afterEach(async () => {
    await store?.close();
    store = null;
  });

  function upgraded(): Store {
    store = openStore({
      path: MEMORY_PATH,
      image: bytes,
      encryptor: new StubEncryptor(),
      catalog: new SetCatalogIndex([
        'gmail.send-to-zone-self',
        'gmail[internal].send-to',
        'gmail[unlabelled].send-to',
        'gmail[unlabelled].read-from',
        'github.repo-read',
      ]),
      clock: new ManualClock(NOW),
    });
    expect(store.schemaVersion).toBe(loadMigrations().at(-1)?.version);
    return store;
  }
  const refusalOf = (s: Store, id: string) => ({
    risks: s.db
      .prepare<[string], { risk_ids_json: string }>(
        'SELECT risk_ids_json FROM permission_refusals WHERE id = ?',
      )
      .get(id)?.risk_ids_json,
    lines: s.db
      .prepare<[string], { holding_id: string; risk_id: string }>(
        `SELECT holding_id, risk_id FROM permission_refusal_lines WHERE refusal_id = ?
         ORDER BY risk_id`,
      )
      .all(id),
  });

  it('writes a zone line on its label, and keeps a built-in one', () => {
    expect(refusalOf(upgraded(), 'r-mapped')).toEqual({
      risks: '["gmail.send-to-zone-self","gmail[unlabelled].send-to"]',
      lines: [
        { holding_id: 'h-gm', risk_id: 'gmail.send-to-zone-self' },
        { holding_id: 'h-gm', risk_id: 'gmail[unlabelled].send-to' },
      ],
    });
  });

  it('drops a line whose label the account does not get, and keeps the rest', () => {
    expect(refusalOf(upgraded(), 'r-mixed')).toEqual({
      risks: '["gmail[unlabelled].read-from"]',
      lines: [{ holding_id: 'h-gm', risk_id: 'gmail[unlabelled].read-from' }],
    });
  });

  it('deletes a refusal left with no line', () => {
    expect(refusalOf(upgraded(), 'r-empty')).toEqual({ risks: undefined, lines: [] });
  });

  it('leaves the refusal of another service alone', () => {
    expect(refusalOf(upgraded(), 'r-gh')).toEqual({
      risks: '["github.repo-read"]',
      lines: [{ holding_id: 'h-gh', risk_id: 'github.repo-read' }],
    });
  });

  it('asks the permission of a migrated refusal on its new line', async () => {
    const s = upgraded();
    const asked = await s.requests.askPermission({
      refusalId: 'r-mapped',
      missionId: 'm-gm',
      tokenId: 't-gm',
      reason: 'to answer a customer',
      expirySeconds: 3600,
    });
    expect(asked).toMatchObject({ ok: true, created: true });
    const request = asked.ok ? await s.requests.getById(asked.requestId) : null;
    expect(request?.riskIds).toEqual(['gmail.send-to-zone-self', 'gmail[unlabelled].send-to']);
    expect(request?.lines.map((line) => line.riskId)).toEqual([
      'gmail.send-to-zone-self',
      'gmail[unlabelled].send-to',
    ]);
  });

  it('joins the permission request already open on the same line', async () => {
    const asked = await upgraded().requests.askPermission({
      refusalId: 'r-join',
      missionId: 'm-gm',
      tokenId: 't-gm',
      reason: 'to write to the team',
      expirySeconds: 3600,
    });
    expect(asked).toEqual({ ok: true, requestId: 'q-open', created: false });
  });
});
