/**
 * Migration 0053 — a permission refusal recorded before 0048 names the unqualified risk
 * 0048 wrote (`supabase[prod].auth.user-write-one` → `supabase.auth.user-write-one`), so
 * handed to `request_permission` after the update it opens a request that can be granted.
 * The store at schema 52 is written in SQL, 0048 applied at MIGRATED_AT; each test is one
 * default the migration lists, the last one the whole path through the door.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { supabasePlugin } from '@vaubaan/plugin-supabase';

import { serializeSecret } from '../../../src/server/accounts';
import { budgetMissionOf } from '../../../src/server/budget';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb } from '../../../src/server/store/db.ts';
import { openStore, SetCatalogIndex, type Store } from '../../../src/server/store/index.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { executionInstance, line, type RpcBody } from '../../support/execution/testing';
import { StubEncryptor } from '../../support/store/testing.ts';

const AT = '2026-12-08T08:55:00.000Z';
const MIGRATED_AT = '2026-12-08T08:58:00.000Z';
const LATER = '2026-12-08T08:59:00.000Z';
const NOW = '2026-12-08T09:00:00.000Z';
const EXPIRES = '2026-12-08T09:10:00.000Z';

type Value = string | number | null;

/** A store at 0052 with refusals recorded before and after 0048, upgraded: its image. */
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
         'fp-q', ?, ?, '["supabase[prod].migration-write"]')`,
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

    runMigrations(db, migrations, new ManualClock(NOW));
    return db.serialize();
  } finally {
    db.close();
  }
}

describe('migration 0053: refusals recorded before 0048 name its unqualified risks', () => {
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
        'supabase.read-data',
        'supabase.auth.user-write-one',
        'supabase.migration-write',
        'fly.deploy',
        'vercel[prod].deploy',
        'gmail[unlabelled].send-to',
        'depot[staging].write',
      ]),
      clock: new ManualClock(NOW),
    });
    expect(store.schemaVersion).toBe(53);
    return store;
  }
  const refusalOf = (s: Store, id: string) => ({
    risks: s.db
      .prepare<[string], { risk_ids_json: string }>(
        'SELECT risk_ids_json FROM permission_refusals WHERE id = ?',
      )
      .get(id)?.risk_ids_json,
    lines: s.db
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

  it('asks the permission of a migrated refusal on its unqualified line', async () => {
    const s = upgraded();
    const asked = await s.requests.askPermission({
      refusalId: 'r-supa',
      missionId: 'm-supa',
      tokenId: 't-supa',
      reason: 'to add a user',
      expirySeconds: 3600,
    });
    expect(asked).toMatchObject({ ok: true, created: true });
    const request = asked.ok ? await s.requests.getById(asked.requestId) : null;
    expect(request?.lines.map((l) => l.riskId)).toEqual([
      'supabase.auth.user-write-one',
      'supabase.read-data',
    ]);
  });

  it('joins the permission request opened before 0048 on the same line', async () => {
    const asked = await upgraded().requests.askPermission({
      refusalId: 'r-join',
      missionId: 'm-supa',
      tokenId: 't-supa',
      reason: 'to migrate',
      expirySeconds: 3600,
    });
    expect(asked).toEqual({ ok: true, requestId: 'q-open', created: false });
  });
});

describe('migration 0053 through the door: a Supabase refusal of before, asked and granted', () => {
  it('grants the request and the call reaches the service', async () => {
    const upstream: string[] = [];
    const rig = await executionInstance({
      plugins: [supabasePlugin],
      deps: {
        serviceFetch: async (input: RequestInfo | URL) => {
          const url = String(input instanceof Request ? input.url : input);
          upstream.push(url);
          const body = url.endsWith('/api-keys')
            ? [{ name: 'service_role', api_key: 'demo-fake-service-role-key' }]
            : { id: 'u-1', email: 'demo@example.com' };
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
      },
    });
    try {
      const { root, ada } = rig;
      const account = await root.store.accounts.create({
        service: 'supabase',
        owner: { kind: 'user', id: ada.id },
        displayName: 'Acme Supabase',
        credential: serializeSecret({
          kind: 'api-key',
          fields: { access_token: 'sbp_demo_fake' },
          metadata: {},
        }),
      });
      await root.store.accounts.syncDiscoveredResources(account.id, [
        { ref: 'prdprojectref', displayName: 'app-prod', serviceLabel: null },
      ]);
      const issued = await root.missions.service.issue(ada, {
        name: 'Supabase prod',
        accounts: [
          {
            account_id: account.id,
            resources: { scope: 'all' },
            policy: [line('supabase.read-data')],
          },
        ],
        period: { kind: 'recurring', length_seconds: 86_400 },
        expires_at: null,
      });
      if (!issued.ok) throw new Error(JSON.stringify(issued));
      const mission = {
        mission: issued.mission,
        token: issued.token.secret,
        prefix: issued.token.prefix,
      };
      const createUser = () =>
        rig.call(mission, 'supabase__create_user', {
          project_ref: 'prdprojectref',
          email: 'demo@example.com',
        });
      const refused = await createUser();
      expect(refused.error?.data?.code).toBe('risk-not-accepted');
      const refusalId = String(refused.error?.data?.refusal_id);

      // The refusal as a store recorded it before 0048, then 0053 over it.
      const { db } = root.store;
      db.prepare(
        `UPDATE permission_refusal_lines SET risk_id = 'supabase[prod].auth.user-write-one'
         WHERE refusal_id = ?`,
      ).run(refusalId);
      db.prepare(
        `UPDATE permission_refusals
         SET risk_ids_json = '["supabase[prod].auth.user-write-one"]',
             created_at = '2026-01-01T00:00:00.000Z'
         WHERE id = ?`,
      ).run(refusalId);
      const migration = loadMigrations().find((m) => m.version === 53);
      if (!migration) throw new Error('migration 0053 missing');
      db.exec(migration.sql);

      const asked: RpcBody = await rig.call(mission, 'vaubaan__request_permission', {
        refusal_id: refusalId,
        reason: 'to add the demo user',
      });
      const text = (asked.result?.content as { text: string }[] | undefined)?.[0]?.text ?? '{}';
      const requestId = String((JSON.parse(text) as { request_id?: string }).request_id);
      const request = await root.store.requests.getById(requestId);
      expect(request?.lines.map((l) => l.riskId)).toEqual(['supabase.auth.user-write-one']);

      const stored = await root.store.missions.getById(mission.mission.id);
      if (!stored) throw new Error('missing mission');
      const before = budgetMissionOf(stored).policy;
      const changed = await root.missions.service.changePermissions(ada, mission.mission.id, {
        policy: [
          ...before,
          ...(request?.lines ?? []).map((l) => ({
            ...line(l.riskId, 5),
            holding_id: l.holdingId,
          })),
        ],
        expected_policy: before,
        request_id: requestId,
      });
      expect(changed).toMatchObject({ ok: true });
      expect((await root.store.requests.getById(requestId))?.state).toBe('granted');

      const mark = upstream.length;
      const replayed = await createUser();
      expect(replayed.error?.data?.code).toBeUndefined();
      expect(upstream.length).toBeGreaterThan(mark);
    } finally {
      await rig.close();
    }
  });
});
