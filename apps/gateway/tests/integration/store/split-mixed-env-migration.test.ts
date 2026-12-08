/**
 * Migration 0044 — every resource set is one environment (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths). The sets migration
 * 0033 kept whole while they mixed environments are split by environment, as the next
 * edit split them, and the column goes. Stored versions are rewritten the same way.
 *
 * Every result reaches a subset of what the mixed set reached: a group keeps `future`
 * only for its own environment and yields it to a set that already takes it there; an
 * empty set keeps the future resources of the account's default environment only; a new
 * group starts with the counters the set had consumed.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';

const AT = '2026-11-20T08:00:00.000Z';

/** As SQLite orders the lines of a version: by set, then risk, byte for byte. */
function byKey(a: string[], b: string[]): number {
  const x = `${a[0]}\n${a[1]}`;
  const y = `${b[0]}\n${b[1]}`;
  return x < y ? -1 : x > y ? 1 : 0;
}

interface SetRow {
  id: string;
  position: number;
  future: number;
  env: string | null;
  trust_levels_json: string | null;
}

interface VersionSet {
  id: string;
  position: number;
  future: boolean;
  env: string | null;
  resource_ids: string[];
  trust_levels: Record<string, string>;
  mixed_env?: boolean;
}

interface VersionConfig {
  accounts: { account_id: string; resource_sets: VersionSet[] }[];
  policy: { resource_set_id: string; risk_id: string; quota: number }[];
}

describe('resource sets mixing environments, before migration 0044', () => {
  const clock = new ManualClock();
  let db: StoreDb;
  const run = (sql: string, ...params: (string | number | null)[]) =>
    db.prepare(sql).run(...params);

  beforeEach(() => {
    db = openDb({ path: MEMORY_PATH });
  });
  afterEach(() => {
    db.close();
  });

  function setSql(mixed: 0 | 1): string {
    return `INSERT INTO mission_resource_sets (id, mission_id, account_id, position, future, env, mixed_env, trust_levels_json)
       VALUES (?, ?, ?, ?, ?, ?, ${mixed}, ?)`;
  }

  function line(mission: string, set: string, risk: string, quota = 5): void {
    run(
      `INSERT INTO mission_policy (mission_id, resource_set_id, risk_id, quota, rate_limit, rate_window_seconds, gate)
       VALUES (?, ?, ?, ?, 3, 60, 'auto')`,
      mission,
      set,
      risk,
      quota,
    );
  }

  function version(mission: string, number: number, config: VersionConfig): void {
    run(
      `INSERT INTO mission_versions (mission_id, number, created_at, cause, author_kind, config_json)
       VALUES (?, ?, ?, ?, 'gateway', ?)`,
      mission,
      number,
      AT,
      number === 1 ? 'before-versions' : 'resources-discovered',
      JSON.stringify({
        name: mission,
        expires_at: null,
        period: { kind: 'one-off' },
        ...config,
      }),
    );
  }

  const vset = (
    id: string,
    position: number,
    future: boolean,
    env: string | null,
    mixed: boolean,
    resourceIds: string[],
    trustLevels: Record<string, string> = {},
  ): VersionSet => ({
    id,
    position,
    future,
    env,
    mixed_env: mixed,
    resource_ids: resourceIds,
    trust_levels: trustLevels,
  });
  const vline = (set: string, risk: string, quota = 5) => ({
    resource_set_id: set,
    risk_id: risk,
    quota,
    rate_limit: { max: 3, window_seconds: 60 },
    gate: 'auto',
  });

  function seedAtVersion43(): void {
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version < 44),
      clock,
    );
    run(
      "INSERT INTO users (id, identity_key, subject, email, status, created_at) VALUES ('ada', 'k', 's', 'ada@x', 'active', ?)",
      AT,
    );
    const account = `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status, created_at, updated_at, default_env)
       VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?, ?)`;
    run(account, 'gh', 'github', 'acme', AT, AT, null);
    run(account, 'sb', 'supabase', 'db', AT, AT, 'staging');
    run(account, 'fly', 'fly', 'empty', AT, AT, null);
    const resource = `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at, env)
       VALUES (?, ?, ?, ?, ?, ?)`;
    run(resource, 'r-api', 'gh', 'acme/api', 'api', AT, 'staging');
    run(resource, 'r-app', 'gh', 'acme/app', 'app', AT, null);
    run(resource, 'r-web', 'gh', 'acme/web', 'web', AT, 'prod');
    run(resource, 'r-zed', 'gh', 'acme/zed', 'zed', AT, 'prod');
    run(resource, 'r-new', 'gh', 'acme/new', 'new', AT, 'prod');
    const mission = `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, created_at, updated_at)
       VALUES (?, ?, 'ada', 'active', ?, ?, ?)`;
    const missionAccount = 'INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)';
    const selected = `INSERT INTO mission_resources (mission_id, account_id, resource_id, resource_set_id, source)
       VALUES (?, ?, ?, ?, ?)`;

    // m1: the whole of gh as 0033 left it (three environments, future on), then a prod
    // set with future on of its own.
    run(mission, 'm1', 'M1', AT, AT, AT);
    run(missionAccount, 'm1', 'gh');
    run(setSql(1), 'm1:gh', 'm1', 'gh', 1, 1, null, '{"read":"careful"}');
    run(setSql(0), 'm1:prod', 'm1', 'gh', 2, 1, 'prod', null);
    for (const r of ['r-api', 'r-app', 'r-web', 'r-zed']) {
      run(selected, 'm1', 'gh', r, 'm1:gh', r === 'r-zed' ? 'future' : 'issuance');
    }
    run(selected, 'm1', 'gh', 'r-new', 'm1:prod', 'issuance');
    line('m1', 'm1:gh', 'github.code-read');
    line('m1', 'm1:gh', 'github[prod].merge');
    line('m1', 'm1:gh', 'github[staging].deploy');
    line('m1', 'm1:gh', 'github[dev].deploy');
    line('m1', 'm1:prod', 'github.code-read', 1);
    run("INSERT INTO mission_logs (id, mission_id, created_at) VALUES ('log1', 'm1', ?)", AT);
    const counter = `INSERT INTO mission_log_counters (mission_log_id, resource_set_id, risk_id, period_start, consumed)
       VALUES ('log1', ?, ?, ?, ?)`;
    run(counter, 'm1:gh', 'github.code-read', AT, 3);
    run(counter, 'm1:gh', 'github[prod].merge', AT, 1);
    run(
      "INSERT INTO mission_trust_marks (mission_id, resource_set_id, macro_action_id, snoozed_at) VALUES ('m1', 'm1:gh', 'read', ?)",
      AT,
    );
    // Version 1: fewer resources, one of them gone since; version 2: as the tables are.
    version('m1', 1, {
      accounts: [
        {
          account_id: 'gh',
          resource_sets: [vset('m1:gh', 1, true, null, true, ['r-app', 'r-gone', 'r-web'])],
        },
      ],
      policy: [
        vline('m1:gh', 'github.code-read'),
        vline('m1:gh', 'github[prod].merge'),
        vline('m1:gh', 'github[staging].deploy'),
      ],
    });
    version('m1', 2, {
      accounts: [
        {
          account_id: 'gh',
          resource_sets: [
            vset('m1:gh', 1, true, null, true, ['r-api', 'r-app', 'r-web', 'r-zed'], {
              read: 'careful',
            }),
            vset('m1:prod', 2, true, 'prod', false, ['r-new']),
          ],
        },
      ],
      policy: [
        vline('m1:gh', 'github.code-read'),
        vline('m1:gh', 'github[dev].deploy'),
        vline('m1:gh', 'github[prod].merge'),
        vline('m1:gh', 'github[staging].deploy'),
        vline('m1:prod', 'github.code-read', 1),
      ],
    });

    // m2: whole accounts with no resource yet, one with a default environment.
    run(mission, 'm2', 'M2', AT, AT, AT);
    run(missionAccount, 'm2', 'sb');
    run(missionAccount, 'm2', 'fly');
    run(setSql(1), 'm2:sb', 'm2', 'sb', 1, 1, null, null);
    run(setSql(1), 'm2:fly', 'm2', 'fly', 1, 1, null, null);
    line('m2', 'm2:sb', 'supabase[prod].row-write');
    line('m2', 'm2:fly', 'fly.deploy');

    // m3: a list that mixed environments once, one environment left, no future.
    run(mission, 'm3', 'M3', AT, AT, AT);
    run(missionAccount, 'm3', 'gh');
    run(setSql(1), 'm3:gh', 'm3', 'gh', 1, 0, null, null);
    run(selected, 'm3', 'gh', 'r-app', 'm3:gh', 'issuance');
    line('m3', 'm3:gh', 'github[prod].merge');

    // m4: edited since its version 1, whose mixed set no longer exists.
    run(mission, 'm4', 'M4', AT, AT, AT);
    run(missionAccount, 'm4', 'gh');
    run(setSql(0), 'm4:now', 'm4', 'gh', 1, 0, 'prod', null);
    run(selected, 'm4', 'gh', 'r-web', 'm4:now', 'edit');
    version('m4', 1, {
      accounts: [
        {
          account_id: 'gh',
          resource_sets: [vset('m4:old', 1, false, null, true, ['r-app', 'r-web'])],
        },
      ],
      policy: [vline('m4:old', 'github.code-read'), vline('m4:old', 'github[prod].merge')],
    });
  }

  function migrate(): void {
    // Up to 0047: 0048 renames the sets into holdings.
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version < 48),
      clock,
    );
  }

  function sets(mission: string, account: string): SetRow[] {
    return db
      .prepare<[string, string], SetRow>(
        `SELECT id, position, future, env, trust_levels_json FROM mission_resource_sets
         WHERE mission_id = ? AND account_id = ? ORDER BY position`,
      )
      .all(mission, account);
  }
  function resourcesOf(set: string): string[] {
    return db
      .prepare<[string], { resource_id: string }>(
        'SELECT resource_id FROM mission_resources WHERE resource_set_id = ? ORDER BY resource_id',
      )
      .all(set)
      .map((r) => r.resource_id);
  }
  function linesOf(set: string): string[] {
    return db
      .prepare<[string], { risk_id: string }>(
        'SELECT risk_id FROM mission_policy WHERE resource_set_id = ? ORDER BY risk_id',
      )
      .all(set)
      .map((r) => r.risk_id);
  }
  function configOf(mission: string, number: number): VersionConfig {
    const row = db
      .prepare<[string, number], { config_json: string }>(
        'SELECT config_json FROM mission_versions WHERE mission_id = ? AND number = ?',
      )
      .get(mission, number);
    if (!row) throw new Error('no version');
    return JSON.parse(row.config_json) as VersionConfig;
  }

  it('splits a set by environment: first group keeps the id, lines by environment, future yielded', () => {
    seedAtVersion43();
    migrate();

    const [staging, none, prod, own] = sets('m1', 'gh');
    if (!staging || !none || !prod || !own) throw new Error('four sets expected');
    // In the order of the first ref of each group: acme/api, acme/app, acme/web.
    expect(staging).toEqual({
      id: 'm1:gh',
      position: 1,
      future: 1,
      env: 'staging',
      trust_levels_json: '{"read":"careful"}',
    });
    expect(none).toMatchObject({ position: 2, future: 1, env: null });
    // The prod set of its own takes prod's future resources already.
    expect(prod).toMatchObject({ position: 3, future: 0, env: 'prod' });
    expect(own).toEqual({
      id: 'm1:prod',
      position: 4,
      future: 1,
      env: 'prod',
      trust_levels_json: null,
    });
    expect(none.trust_levels_json).toBe('{"read":"careful"}');
    expect(none.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );

    expect(resourcesOf('m1:gh')).toEqual(['r-api']);
    expect(resourcesOf(none.id)).toEqual(['r-app']);
    expect(resourcesOf(prod.id)).toEqual(['r-web', 'r-zed']);
    expect(resourcesOf('m1:prod')).toEqual(['r-new']);
    // A line qualified with an environment no group holds stays with the first.
    expect(linesOf('m1:gh')).toEqual([
      'github.code-read',
      'github[dev].deploy',
      'github[staging].deploy',
    ]);
    expect(linesOf(none.id)).toEqual(['github.code-read']);
    expect(linesOf(prod.id)).toEqual(['github.code-read', 'github[prod].merge']);

    // A new group starts with what the set had consumed on its lines.
    expect(
      db
        .prepare(
          'SELECT resource_set_id, risk_id, consumed FROM mission_log_counters ORDER BY resource_set_id, risk_id',
        )
        .all(),
    ).toEqual(
      expect.arrayContaining([
        { resource_set_id: none.id, risk_id: 'github.code-read', consumed: 3 },
        { resource_set_id: prod.id, risk_id: 'github.code-read', consumed: 3 },
        { resource_set_id: prod.id, risk_id: 'github[prod].merge', consumed: 1 },
      ]),
    );
    expect(
      db
        .prepare<[string], { n: number }>(
          'SELECT COUNT(*) AS n FROM mission_log_counters WHERE resource_set_id = ?',
        )
        .get(none.id),
    ).toEqual({ n: 1 });
    expect(
      db
        .prepare('SELECT resource_set_id FROM mission_trust_marks ORDER BY resource_set_id')
        .all()
        .map((r) => (r as { resource_set_id: string }).resource_set_id)
        .sort(),
    ).toEqual(['m1:gh', none.id, prod.id].sort());
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('keeps an empty set to the default environment, a single group whole, and drops the column', () => {
    seedAtVersion43();
    migrate();

    expect(sets('m2', 'sb')).toEqual([
      { id: 'm2:sb', position: 1, future: 1, env: 'staging', trust_levels_json: null },
    ]);
    expect(sets('m2', 'fly')).toEqual([
      { id: 'm2:fly', position: 1, future: 1, env: null, trust_levels_json: null },
    ]);
    expect(linesOf('m2:sb')).toEqual(['supabase[prod].row-write']);
    // One group left: nothing is split, every line stays.
    expect(sets('m3', 'gh')).toEqual([
      { id: 'm3:gh', position: 1, future: 0, env: null, trust_levels_json: null },
    ]);
    expect(linesOf('m3:gh')).toEqual(['github[prod].merge']);

    const columns = db
      .prepare<[], { name: string }>("SELECT name FROM pragma_table_info('mission_resource_sets')")
      .all()
      .map((c) => c.name);
    expect(columns).not.toContain('mixed_env');
    expect(db.prepare("SELECT name FROM sqlite_temp_master WHERE type = 'table'").all()).toEqual(
      [],
    );
  });

  it('rewrites the versions the same way, with the ids of the live groups', () => {
    seedAtVersion43();
    migrate();
    const [, none, prod] = sets('m1', 'gh');
    if (!none || !prod) throw new Error('fixture');

    // The latest version is what the tables hold.
    const latest = configOf('m1', 2);
    expect(latest.accounts).toEqual([
      {
        account_id: 'gh',
        resource_sets: [
          {
            id: 'm1:gh',
            position: 1,
            future: true,
            env: 'staging',
            resource_ids: ['r-api'],
            trust_levels: { read: 'careful' },
          },
          {
            id: none.id,
            position: 2,
            future: true,
            env: null,
            resource_ids: ['r-app'],
            trust_levels: { read: 'careful' },
          },
          {
            id: prod.id,
            position: 3,
            future: false,
            env: 'prod',
            resource_ids: ['r-web', 'r-zed'],
            trust_levels: { read: 'careful' },
          },
          {
            id: 'm1:prod',
            position: 4,
            future: true,
            env: 'prod',
            resource_ids: ['r-new'],
            trust_levels: {},
          },
        ],
      },
    ]);
    const livePolicy = db
      .prepare<[], { resource_set_id: string; risk_id: string }>(
        "SELECT resource_set_id, risk_id FROM mission_policy WHERE mission_id = 'm1' ORDER BY resource_set_id, risk_id",
      )
      .all();
    expect(
      latest.policy.map((p) => ({ resource_set_id: p.resource_set_id, risk_id: p.risk_id })),
    ).toEqual(livePolicy);

    // Version 1: the gone resource is left out; its groups take the live ids of their
    // environments, the first one (no label) keeping the qualified lines no group holds.
    const old = configOf('m1', 1);
    expect(old.accounts[0]?.resource_sets).toEqual([
      {
        id: none.id,
        position: 1,
        future: true,
        env: null,
        resource_ids: ['r-app'],
        trust_levels: {},
      },
      {
        id: prod.id,
        position: 2,
        future: true,
        env: 'prod',
        resource_ids: ['r-web'],
        trust_levels: {},
      },
    ]);
    expect(old.policy.map((p) => [p.resource_set_id, p.risk_id])).toEqual(
      [
        [none.id, 'github.code-read'],
        [none.id, 'github[staging].deploy'],
        [prod.id, 'github.code-read'],
        [prod.id, 'github[prod].merge'],
      ].sort(byKey),
    );

    // m4: the set is no longer live; its first group keeps its id.
    const m4 = configOf('m4', 1);
    const [first, second] = m4.accounts[0]?.resource_sets ?? [];
    expect(first).toEqual({
      id: 'm4:old',
      position: 1,
      future: false,
      env: null,
      resource_ids: ['r-app'],
      trust_levels: {},
    });
    expect(second).toMatchObject({
      position: 2,
      future: false,
      env: 'prod',
      resource_ids: ['r-web'],
    });
    expect(m4.policy.map((p) => [p.resource_set_id, p.risk_id])).toEqual(
      [
        ['m4:old', 'github.code-read'],
        [second?.id ?? '', 'github.code-read'],
        [second?.id ?? '', 'github[prod].merge'],
      ].sort(byKey),
    );

    // No version keeps the flag, and a version is still immutable.
    const all = db
      .prepare<[], { config_json: string }>('SELECT config_json FROM mission_versions')
      .all();
    for (const row of all) expect(row.config_json).not.toContain('mixed_env');
    expect(() =>
      db.prepare("UPDATE mission_versions SET created_at = 'x' WHERE mission_id = 'm1'").run(),
    ).toThrow(/immutable/);
  });
});
