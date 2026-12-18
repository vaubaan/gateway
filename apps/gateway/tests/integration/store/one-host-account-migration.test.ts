/**
 * Migration 0040 — one Vaubaan (`host`) account per person, held by the store.
 *
 * An instance at 0039 may hold duplicates (two connects at once). Per person and service the
 * migration keeps the oldest active account, revokes the others as a disconnect does, leaves
 * their missions where they are and writes one `account-revoked` entry each by the actor
 * `migration`. The store at 0039 is written in its own columns, then opened: every migration
 * runs on it, 0070 (account users) included. After them, the store refuses a second one.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATION_ACTOR_ID } from '@vaubaan/gateway-core';

import { SetCatalogIndex } from '../../../src/server/store/catalog-index.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb } from '../../../src/server/store/db.ts';
import {
  HostAccountTakenError,
  isUuidV7,
  openStore,
  type Store,
} from '../../../src/server/store/index.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { StubEncryptor } from '../../support/store/testing.ts';

const HOST = JSON.stringify({ credential_kind: 'host' });

interface Row {
  readonly id: string;
  readonly service?: string;
  readonly owner: string;
  readonly status?: 'active' | 'expired' | 'revoked';
  /** Minutes after the first account. */
  readonly at: number;
  readonly host?: boolean;
}

describe('migration 0040: one Vaubaan account per person', () => {
  const clock = new ManualClock();
  let store: Store | null = null;

  afterEach(async () => {
    await store?.close();
    store = null;
  });

  /** A store at 0039 holding these accounts and missions, then opened at the last version. */
  function opened(rows: readonly Row[], missions: readonly [string, string][] = []): Store {
    const db = openDb({ path: MEMORY_PATH });
    let image: Buffer;
    try {
      runMigrations(
        db,
        loadMigrations().filter((m) => m.version < 40),
        clock,
      );
      const run = (sql: string, ...params: (string | null)[]) => db.prepare(sql).run(...params);
      for (const id of ['ada', 'bob']) {
        run(
          `INSERT INTO users (id, identity_key, subject, email, status, created_at)
           VALUES (?, ?, ?, ?, 'active', '2026-01-01T00:00:00.000Z')`,
          id,
          `k-${id}`,
          `s-${id}`,
          `${id}@x`,
        );
      }
      for (const row of rows) {
        const at = new Date(Date.UTC(2026, 0, 1, 0, row.at)).toISOString();
        run(
          `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status,
             metadata_json, created_at, updated_at, revoked_at)
           VALUES (?, ?, 'user', ?, ?, ?, ?, ?, ?, ?)`,
          row.id,
          row.service ?? 'vaubaan',
          row.owner,
          row.id,
          row.status ?? 'active',
          row.host === false ? null : HOST,
          at,
          at,
          row.status === 'revoked' ? at : null,
        );
      }
      for (const [mission, account] of missions) {
        run(
          `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, created_at, updated_at)
           VALUES (?, 'Platform management', 'ada', 'active', '2026-01-01T00:00:00.000Z',
                   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
          mission,
        );
        run(
          'INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)',
          mission,
          account,
        );
      }
      image = db.serialize();
    } finally {
      db.close();
    }
    store = openStore({
      path: MEMORY_PATH,
      image,
      encryptor: new StubEncryptor(),
      catalog: new SetCatalogIndex([]),
      clock,
    });
    return store;
  }

  function statusOf(s: Store, id: string): string | undefined {
    return s.db
      .prepare<[string], { status: string }>('SELECT status FROM accounts WHERE id = ?')
      .get(id)?.status;
  }

  function migrationEntries(s: Store) {
    return s.db
      .prepare<
        [],
        {
          id: string;
          user_id: string;
          act: string;
          object_id: string;
          before_json: string;
          after_json: string;
        }
      >(
        `SELECT id, user_id, act, object_id, before_json, after_json FROM audit
         WHERE user_id = 'migration' AND act = 'account-revoked' ORDER BY object_id`,
      )
      .all();
  }

  it('keeps the oldest active account, revokes the others, leaves their missions and audits each', async () => {
    const s = opened(
      [
        { id: 'a-expired', owner: 'ada', status: 'expired', at: 1 },
        { id: 'a-kept', owner: 'ada', at: 2 },
        { id: 'a-second', owner: 'ada', at: 3 },
        { id: 'a-third', owner: 'ada', at: 4 },
        { id: 'a-gone', owner: 'ada', status: 'revoked', at: 5 },
        { id: 'b-one', owner: 'bob', at: 6 },
      ],
      [['m1', 'a-second']],
    );

    expect(statusOf(s, 'a-kept')).toBe('active');
    expect(statusOf(s, 'b-one')).toBe('active');
    for (const id of ['a-expired', 'a-second', 'a-third', 'a-gone']) {
      expect(statusOf(s, id), id).toBe('revoked');
    }
    // Not moved: the mission still names the account it was issued on.
    expect((await s.missions.getById('m1'))?.accounts.map((a) => a.accountId)).toEqual([
      'a-second',
    ]);

    const entries = migrationEntries(s);
    expect(entries.map((e) => e.object_id)).toEqual(['a-expired', 'a-second', 'a-third']);
    for (const entry of entries) {
      expect(isUuidV7(entry.id), entry.id).toBe(true);
      expect(entry).toMatchObject({ user_id: MIGRATION_ACTOR_ID, act: 'account-revoked' });
      // History: the entry names the owner, as the store said it then.
      expect(JSON.parse(entry.after_json)).toMatchObject({
        service: 'vaubaan',
        status: 'revoked',
        owner: { kind: 'user', id: 'ada' },
        cause: 'duplicate-host-account',
        kept_account_id: 'a-kept',
      });
    }
    const bySecond = entries.find((e) => e.object_id === 'a-second');
    expect(JSON.parse(bySecond?.after_json ?? '{}')).toMatchObject({ mission_ids: ['m1'] });
    expect(JSON.parse(bySecond?.before_json ?? '{}')).toEqual({ status: 'active' });

    // Its user reads the entries the store did not write itself, in the account's activity.
    const read = await s.audit.search({
      scope: {
        missionCreatorUserId: null,
        missionMemberUserId: null,
        accountUserId: 'ada',
        allAdmin: false,
        allCalls: false,
      },
      accountId: 'a-second',
      limit: 10,
    });
    expect(read).toEqual([
      expect.objectContaining({
        kind: 'admin',
        user_id: MIGRATION_ACTOR_ID,
        act: 'account-revoked',
        object: { type: 'account', id: 'a-second' },
      }),
    ]);
  });

  it('keeps the oldest account when none of them is active', () => {
    const s = opened([
      { id: 'first', owner: 'ada', status: 'expired', at: 1 },
      { id: 'second', owner: 'ada', status: 'expired', at: 2 },
    ]);
    expect(statusOf(s, 'first')).toBe('expired');
    expect(statusOf(s, 'second')).toBe('revoked');
  });

  it('changes nothing on an instance without duplicates', () => {
    const s = opened([
      { id: 'one', owner: 'ada', at: 1 },
      { id: 'bobs', owner: 'bob', at: 2 },
      { id: 'gh', service: 'github', owner: 'ada', at: 3, host: false },
      { id: 'gh2', service: 'github', owner: 'ada', at: 4, host: false },
    ]);
    for (const id of ['one', 'bobs', 'gh', 'gh2']) expect(statusOf(s, id), id).toBe('active');
    expect(migrationEntries(s)).toEqual([]);
  });

  it('after it, the store refuses a second Vaubaan account of the same person', async () => {
    const s = opened([]);
    const vaubaan = (firstUserId: string, name: string) => {
      clock.advance(60_000);
      return s.accounts.create({
        service: 'vaubaan',
        firstUserId,
        displayName: name,
        credential: null,
        metadata: { credential_kind: 'host' },
      });
    };
    const first = await vaubaan('ada', 'first');
    await expect(vaubaan('ada', 'second')).rejects.toBeInstanceOf(HostAccountTakenError);
    await expect(vaubaan('ada', 'second')).rejects.toMatchObject({
      service: 'vaubaan',
      userId: 'ada',
    });
    // Another person, and another kind of account of the same person, pass.
    await vaubaan('bob', 'bob');
    await s.accounts.create({
      service: 'github',
      firstUserId: 'ada',
      displayName: 'gh',
      credential: null,
    });
    // Once the first is revoked, the person may connect again.
    await s.accounts.revoke(first.id);
    expect((await vaubaan('ada', 'again')).status).toBe('active');
    const adas = new Set(await s.accountUsers.accountIdsOf('ada'));
    const accounts = await s.accounts.list({ service: 'vaubaan' });
    expect(accounts.filter((a) => adas.has(a.id) && a.status !== 'revoked')).toHaveLength(1);
  });
});
