/**
 * Migration 0048 — labels, rules and what a mission holds replace environments, resource
 * sets and the default environment (intent scope-a-mission-with-my-own-labels, "Keep my
 * missions working through the change"). Each test title is one of the intent's
 * criteria; the store at schema 47 is written in SQL, as a running instance left it.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb } from '../../../src/server/store/db.ts';
import { openStore, SetCatalogIndex, type Store } from '../../../src/server/store/index.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import {
  ADDITIVE_AFTER_RIGHTS,
  migrationsDirBefore,
  RIGHTS_TO_SDK6,
} from '../../support/store/migrations-before.ts';
import { StubEncryptor } from '../../support/store/testing.ts';

const AT = '2026-12-01T08:00:00.000Z';
const PERIOD = '2026-12-01T00:00:00.000Z';

/** A store at 0047: four accounts, four missions, counters and a stored version. */
function imageAt47(): Buffer {
  const db = openDb({ path: MEMORY_PATH });
  try {
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version < 48),
      new ManualClock(),
    );
    const run = (sql: string, ...params: (string | number | null)[]) =>
      db.prepare(sql).run(...params);
    run(
      `INSERT INTO users (id, identity_key, subject, email, status, created_at)
       VALUES ('ada', 'k-ada', 's-ada', 'ada@x', 'active', ?)`,
      AT,
    );
    const account = (id: string, service: string, defaultEnv: string | null) =>
      run(
        `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status,
           created_at, updated_at, default_env)
         VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?, ?)`,
        id,
        service,
        id,
        AT,
        AT,
        defaultEnv,
      );
    const item = (id: string, accountId: string, env: string | null, source = 'owner') =>
      run(
        `INSERT INTO account_resources (id, account_id, ref, env, env_source, display_name,
           discovered_at, first_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        accountId,
        id,
        env,
        source,
        id,
        AT,
        AT,
      );
    account('sb', 'supabase', 'staging');
    item('sb-stg', 'sb', 'staging');
    item('sb-prd', 'sb', 'prod');
    item('sb-new', 'sb', null); // read under the default, staging, before the upgrade
    item('sb-made', 'sb', 'staging');
    item('sb-branch', 'sb', 'preview', 'plugin');
    account('vc', 'vercel', null);
    item('vc-web', 'vc', 'prod');
    item('vc-docs', 'vc', null);
    account('gh', 'github', null);
    item('gh-app', 'gh', 'prod');
    account('st', 'stripe', null);
    item('st-test', 'st', 'test', 'plugin');
    item('st-live', 'st', 'live', 'plugin');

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
    const set = (
      id: string,
      missionId: string,
      accountId: string,
      future: number,
      env: string | null,
      trust: string | null = null,
    ) =>
      run(
        `INSERT INTO mission_resource_sets (id, mission_id, account_id, position, future, env,
           trust_levels_json)
         VALUES (?, ?, ?, 1, ?, ?, ?)`,
        id,
        missionId,
        accountId,
        future,
        env,
        trust,
      );
    const held = (
      missionId: string,
      accountId: string,
      resourceId: string,
      setId: string,
      source: string,
    ) =>
      run(
        `INSERT INTO mission_resources (mission_id, account_id, resource_id, resource_set_id, source)
         VALUES (?, ?, ?, ?, ?)`,
        missionId,
        accountId,
        resourceId,
        setId,
        source,
      );
    const line = (
      missionId: string,
      setId: string,
      riskId: string,
      quota: number,
      rate: number,
      window: number,
      gate: string,
    ) =>
      run(
        `INSERT INTO mission_policy (mission_id, resource_set_id, risk_id, quota, rate_limit,
           rate_window_seconds, gate)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        missionId,
        setId,
        riskId,
        quota,
        rate,
        window,
        gate,
      );

    // Staging on Supabase, now and later (future on), the items it listed and one it created.
    mission('m-staging', 'sb');
    set('s-staging', 'm-staging', 'sb', 1, 'staging', '{"query":"trusting"}');
    held('m-staging', 'sb', 'sb-stg', 's-staging', 'issuance');
    held('m-staging', 'sb', 'sb-made', 's-staging', 'created');
    line('m-staging', 's-staging', 'supabase[staging].bulk-row-write', 5, 3, 60, 'auto');
    line('m-staging', 's-staging', 'supabase[prod].bulk-row-write', 2, 1, 600, 'approval');
    line('m-staging', 's-staging', 'supabase.read', 100, 30, 60, 'auto');
    run("INSERT INTO mission_logs (id, mission_id, created_at) VALUES ('log', 'm-staging', ?)", AT);
    const counter = (riskId: string, consumed: number) =>
      run(
        `INSERT INTO mission_log_counters (mission_log_id, resource_set_id, risk_id, period_start,
           consumed)
         VALUES ('log', 's-staging', ?, ?, ?)`,
        riskId,
        PERIOD,
        consumed,
      );
    counter('supabase[staging].bulk-row-write', 3);
    counter('supabase[prod].bulk-row-write', 1);
    const config = {
      name: 'm-staging',
      expires_at: null,
      period: { kind: 'recurring', length_seconds: 86_400 },
      accounts: [
        {
          account_id: 'sb',
          resource_sets: [
            {
              id: 's-staging',
              position: 1,
              future: true,
              env: 'staging',
              resource_ids: ['sb-made', 'sb-stg'],
              trust_levels: { query: 'trusting' },
            },
          ],
        },
      ],
      policy: [
        {
          resource_set_id: 's-staging',
          risk_id: 'supabase[staging].bulk-row-write',
          quota: 5,
          rate_limit: { max: 3, window_seconds: 60 },
          gate: 'auto',
        },
        {
          resource_set_id: 's-staging',
          risk_id: 'supabase[prod].bulk-row-write',
          quota: 2,
          rate_limit: { max: 1, window_seconds: 600 },
          gate: 'approval',
        },
      ],
    };
    run(
      `INSERT INTO mission_versions (mission_id, number, created_at, cause, author_kind,
         author_user_id, config_json)
       VALUES ('m-staging', 1, ?, 'issued', 'person', 'ada', ?)`,
      AT,
      JSON.stringify(config),
    );

    // Named items on Supabase: one listed at issuance, one a discovery wrote in.
    mission('m-named', 'sb');
    set('s-named', 'm-named', 'sb', 0, null);
    held('m-named', 'sb', 'sb-prd', 's-named', 'issuance');
    held('m-named', 'sb', 'sb-new', 's-named', 'future');
    line('m-named', 's-named', 'supabase.read', 10, 5, 60, 'auto');

    // Vercel's production, now and later; Stripe's live mode.
    mission('m-vercel', 'vc');
    set('s-vercel', 'm-vercel', 'vc', 1, 'prod');
    line('m-vercel', 's-vercel', 'vercel[prod].deploy', 3, 1, 60, 'approval');
    mission('m-stripe', 'st');
    set('s-stripe', 'm-stripe', 'st', 0, null);
    held('m-stripe', 'st', 'st-live', 's-stripe', 'issuance');
    line('m-stripe', 's-stripe', 'stripe[live].read-catalog', 10, 5, 60, 'auto');
    return db.serialize();
  } finally {
    db.close();
  }
}

/** The first holding of a mission as 0048 wrote it (`mission_holdings`, `mission_resources`). */
function holdingIn(s: Store, missionId: string) {
  const holding = s.db
    .prepare<
      [string],
      { id: string; position: number; label: string | null; trust: string | null }
    >(
      `SELECT h.id, h.position, l.name AS label, h.trust_levels_json AS trust
       FROM mission_holdings h LEFT JOIN account_labels l ON l.id = h.label_id
       WHERE h.mission_id = ? ORDER BY h.account_id, h.position LIMIT 1`,
    )
    .get(missionId);
  if (!holding) return undefined;
  const rows = s.db
    .prepare<[string], { resource_id: string; source: string }>(
      'SELECT resource_id, source FROM mission_resources WHERE holding_id = ? ORDER BY resource_id',
    )
    .all(holding.id);
  return {
    id: holding.id,
    position: holding.position,
    label: holding.label,
    resourceIds: rows.map((r) => r.resource_id),
    resourceSources: Object.fromEntries(
      rows.filter((r) => r.source !== 'issuance').map((r) => [r.resource_id, r.source]),
    ),
    trustLevels: holding.trust === null ? undefined : (JSON.parse(holding.trust) as unknown),
  };
}

/** The policy lines of a mission as 0048 wrote them (`mission_policy`). */
function policyIn(s: Store, missionId: string) {
  return s.db
    .prepare<
      [string],
      {
        riskId: string;
        quota: number;
        rateLimit: number;
        rateWindowSeconds: number;
        gate: string;
      }
    >(
      `SELECT risk_id AS riskId, quota, rate_limit AS rateLimit,
         rate_window_seconds AS rateWindowSeconds, gate
       FROM mission_policy WHERE mission_id = ? ORDER BY holding_id, risk_id`,
    )
    .all(missionId);
}

/** The first stored version of a mission, its configuration as 0048 rewrote it. */
function versionConfig(s: Store, missionId: string): { accounts: unknown; policy: unknown } {
  const row = s.db
    .prepare<[string], { config_json: string }>(
      'SELECT config_json FROM mission_versions WHERE mission_id = ? ORDER BY created_at LIMIT 1',
    )
    .get(missionId);
  if (!row) throw new Error(`no version of ${missionId}`);
  return JSON.parse(row.config_json) as { accounts: unknown; policy: unknown };
}

describe('migration 0048: labels replace environments', () => {
  let image: Buffer;
  let store: Store | null = null;

  beforeAll(() => {
    image = imageAt47();
  });
  afterEach(async () => {
    await store?.close();
    store = null;
  });

  // Read as 0048 left them, in the 5.x tables 0083 empties for the SDK 6 plugins.
  const migrationsDir = migrationsDirBefore(RIGHTS_TO_SDK6, ADDITIVE_AFTER_RIGHTS);
  function upgraded(): Store {
    store = openStore({
      path: MEMORY_PATH,
      image,
      migrationsDir,
      encryptor: new StubEncryptor(),
      catalog: new SetCatalogIndex([
        'supabase.bulk-row-write',
        'supabase.read',
        'vercel[prod].deploy',
        'stripe[live].read-catalog',
      ]),
      clock: new ManualClock(),
    });
    expect(store.schemaVersion).toBe(loadMigrations(migrationsDir).at(-1)?.version);
    return store;
  }
  const labelsOf = (s: Store, accountId: string) =>
    s.labels
      .labelsOf(accountId)
      .map((l) => [l.name, l.kind, l.readFrom, l.level])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const itemLabels = async (s: Store, accountId: string) =>
    Object.fromEntries((await s.accounts.listResources(accountId)).map((r) => [r.ref, r.labels]));

  it("Vercel's production, preview and development and a Supabase preview branch's `preview` become service labels; every other environment becomes a user label of the same name, given by hand to the items that carried it", async () => {
    const s = upgraded();
    expect(labelsOf(s, 'vc')).toEqual([
      ['development', 'service', 'path', 'env'],
      ['preview', 'service', 'path', 'env'],
      ['prod', 'service', 'path', 'env'],
    ]);
    expect(s.labels.labelsOf('vc').find((l) => l.name === 'prod')?.word).toBe('production');
    expect(labelsOf(s, 'sb')).toEqual([
      ['preview', 'service', 'discovery', 'project'],
      ['prod', 'user', null, 'project'],
      ['staging', 'user', null, 'project'],
    ]);
    expect(labelsOf(s, 'st')).toEqual([
      ['live', 'service', 'discovery', 'mode'],
      ['test', 'service', 'discovery', 'mode'],
    ]);
    // Migration 0050 then moves every GitHub label to the branch level (github 6.0.0).
    expect(labelsOf(s, 'gh')).toEqual([['prod', 'user', null, 'branch']]);
    expect(await itemLabels(s, 'sb')).toMatchObject({
      'sb-stg': ['staging'],
      'sb-prd': ['prod'],
      'sb-made': ['staging'],
      'sb-branch': ['preview'],
    });
    // Vercel reads its words on the call's path: no project carries one of its own.
    expect(await itemLabels(s, 'vc')).toEqual({ 'vc-web': [], 'vc-docs': [] });
    expect(await itemLabels(s, 'st')).toEqual({ 'st-test': ['test'], 'st-live': ['live'] });
  });

  it('The default environment of an account goes: an item without an environment of its own gets no label', async () => {
    const s = upgraded();
    expect((await itemLabels(s, 'sb'))['sb-new']).toEqual([]);
    const columns = (table: string) =>
      s.db
        .prepare<[], { name: string }>(`SELECT name FROM pragma_table_info('${table}')`)
        .all()
        .map((c) => c.name);
    expect(columns('accounts')).not.toContain('default_env');
    expect(columns('account_resources')).not.toContain('env');
    expect(columns('account_resources')).not.toContain('env_source');
  });

  it('Each account with two environments or more gained one "Never in the same mission" rule keeping those labels apart, dropped with its tables by 0066', async () => {
    // Read where 0048 left them, before 0066: nothing in the store reads them any more.
    const at65 = openDb({ path: MEMORY_PATH, image });
    try {
      runMigrations(
        at65,
        loadMigrations().filter((m) => m.version < 66),
        new ManualClock(),
      );
      const rules = at65
        .prepare<[], { account_id: string; name: string }>(
          `SELECT r.account_id, l.name FROM account_rule_labels rl
             JOIN account_rules r ON r.id = rl.rule_id
             JOIN account_labels l ON l.id = rl.label_id
           ORDER BY r.account_id, l.name`,
        )
        .all();
      expect(rules.map((r) => [r.account_id, r.name])).toEqual([
        ['sb', 'preview'],
        ['sb', 'prod'],
        ['sb', 'staging'],
        ['st', 'live'],
        ['st', 'test'],
      ]);
    } finally {
      at65.close();
    }
    const s = upgraded();
    const left = s.db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'account_rule%'",
      )
      .all();
    expect(left).toEqual([]);
  });

  it('A mission scoped by environment is scoped by that label, now and later, with the trust level it had; a mission that named items keeps those items', async () => {
    const s = upgraded();
    // 0048 wrote the holdings the engine decided on until the labels carried rights (0057,
    // batch 3): read as 0048 left them, in its own tables, until batch 8 drops them.
    const holdingOf = async (missionId: string) => holdingIn(s, missionId);
    // Now and later: the label, and by name only the item it created.
    expect(await holdingOf('m-staging')).toMatchObject({
      id: 's-staging',
      label: 'staging',
      resourceIds: ['sb-made'],
      resourceSources: { 'sb-made': 'created' },
      trustLevels: { query: 'trusting' },
    });
    expect(await holdingOf('m-vercel')).toMatchObject({ label: 'prod', resourceIds: [] });
    // Named items stay named; one a discovery wrote in reads as an edit.
    const named = await holdingOf('m-named');
    expect(named).toMatchObject({ label: null });
    expect([...(named?.resourceIds ?? [])].sort()).toEqual(['sb-new', 'sb-prd']);
    expect(named?.resourceSources).toEqual({ 'sb-new': 'edit' });
    // The stored version says the same.
    expect(versionConfig(s, 'm-staging').accounts).toEqual([
      {
        account_id: 'sb',
        holdings: [
          {
            id: 's-staging',
            position: 1,
            label: 'staging',
            resource_ids: ['sb-made'],
            trust_levels: { query: 'trusting' },
          },
        ],
      },
    ]);
  });

  it("A risk a catalog qualified by a word that is not a service label becomes the one risk it now is, on the same holding with the strictest gate and limits; Stripe's test and live stay qualified", async () => {
    const s = upgraded();
    const policy = policyIn(s, 'm-staging');
    expect(
      policy
        .map((p) => [p.riskId, p.quota, p.rateLimit, p.rateWindowSeconds, p.gate])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['supabase.bulk-row-write', 2, 1, 600, 'approval'],
      ['supabase.read', 100, 30, 60, 'auto'],
    ]);
    expect(policyIn(s, 'm-vercel').map((p) => p.riskId)).toEqual(['vercel[prod].deploy']);
    expect(policyIn(s, 'm-stripe').map((p) => p.riskId)).toEqual(['stripe[live].read-catalog']);
    // The counters of the two old lines add up on the one they became.
    expect(
      s.db.prepare('SELECT holding_id, risk_id, consumed FROM mission_log_counters').all(),
    ).toEqual([{ holding_id: 's-staging', risk_id: 'supabase.bulk-row-write', consumed: 4 }]);
    expect(versionConfig(s, 'm-staging').policy).toEqual([
      {
        holding_id: 's-staging',
        risk_id: 'supabase.bulk-row-write',
        quota: 2,
        rate_limit: { max: 1, window_seconds: 600 },
        gate: 'approval',
      },
    ]);
  });
});
