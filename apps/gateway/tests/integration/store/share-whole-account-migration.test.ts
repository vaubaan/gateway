/**
 * Migration 0046 — a share gives the whole account (ADR
 * a-share-gives-the-whole-connection). The list of risks each share carried goes with
 * its table: a share restricted before the migration covers the whole account after
 * it, and a mission accepting a risk outside the old list is grounded.
 */
import { PluginRegistry } from '@vaubaan/plugin-sdk';
import { afterEach, describe, expect, it } from 'vitest';

import { AccountAuthorityService } from '../../../src/server/authority/authority-service.ts';
import { MissionGrounds } from '../../../src/server/authority/mission-grounds.ts';
import { RegistryCatalogIndex } from '../../../src/server/compose/registry.ts';
import { silentLogger } from '../../../src/server/logging/logger.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb } from '../../../src/server/store/db.ts';
import { openStore, type Store } from '../../../src/server/store/index.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import type { MissionRecord } from '../../../src/server/store/types.ts';
import { fakePlugin } from '../../support/compose/testing.ts';
import { StubEncryptor } from '../../support/store/testing.ts';

const AT = '2026-12-01T08:00:00.000Z';
const READ = 'acme.read-things';
const WRITE_PROD = 'acme[prod].thing-write';

describe('a share restricted before migration 0046', () => {
  const clock = new ManualClock();
  const registry = new PluginRegistry([fakePlugin()]);
  let store: Store | null = null;

  afterEach(async () => {
    await store?.close();
    store = null;
  });

  /** A store at 0045 where Ada shared her account with Bob, restricted to `READ`. */
  function imageAt45(): Buffer {
    const db = openDb({ path: MEMORY_PATH });
    try {
      runMigrations(
        db,
        loadMigrations().filter((m) => m.version < 46),
        clock,
      );
      const run = (sql: string, ...params: string[]) => db.prepare(sql).run(...params);
      const user = `INSERT INTO users (id, identity_key, subject, email, status, created_at)
         VALUES (?, ?, ?, ?, 'active', ?)`;
      run(user, 'ada', 'k-ada', 's-ada', 'ada@x', AT);
      run(user, 'bob', 'k-bob', 's-bob', 'bob@x', AT);
      run(
        `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status, created_at, updated_at)
         VALUES ('acme-1', 'acme', 'user', 'ada', 'Acme', 'active', ?, ?)`,
        AT,
        AT,
      );
      run(
        `INSERT INTO shares (id, account_id, target_kind, target_user_id, status, created_by_user_id, created_at)
         VALUES ('s1', 'acme-1', 'user', 'bob', 'active', 'ada', ?)`,
        AT,
      );
      run("INSERT INTO share_restrictions (share_id, risk_id) VALUES ('s1', ?)", READ);
      return db.serialize();
    } finally {
      db.close();
    }
  }

  it('is widened: the table goes, and the beneficiary holds the whole catalog', async () => {
    store = openStore({
      path: MEMORY_PATH,
      image: imageAt45(),
      encryptor: new StubEncryptor(),
      catalog: new RegistryCatalogIndex(registry),
      clock,
    });
    expect(store.schemaVersion).toBeGreaterThanOrEqual(46);
    expect(
      store.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'share_restrictions'",
        )
        .all(),
    ).toEqual([]);

    const [share] = await store.shares.listForAccount('acme-1');
    expect(share).toMatchObject({
      id: 's1',
      status: 'active',
      target: { kind: 'user', id: 'bob' },
    });

    const authority = new AccountAuthorityService({
      registry,
      users: store.users,
      groups: store.groups,
      accounts: store.accounts,
      shares: store.shares,
    });
    const account = await store.accounts.getById('acme-1');
    if (!account) throw new Error('the account is gone');
    const [owner, bob] = await Promise.all([
      authority.authorityOf({ id: 'ada' }, account),
      authority.authorityOf({ id: 'bob' }, account),
    ]);
    expect(bob).toEqual({ ...owner, basis: 'share' });
    expect(bob.riskIds).toContain(WRITE_PROD);

    // A mission of Bob's accepting a risk outside the old restriction is grounded.
    const grounds = new MissionGrounds({
      authority,
      missions: store.missions,
      accounts: store.accounts,
      audit: store.audit,
      clock,
      logger: silentLogger,
    });
    const mission = {
      id: 'm1',
      creatorUserId: 'bob',
      status: 'active',
      accounts: [{ accountId: 'acme-1', labelIds: ['l1'] }],
      holdings: [{ id: 'l1', accountId: 'acme-1', position: 1 }],
      lines: [
        { holdingId: 'l1', riskId: READ },
        { holdingId: 'l1', riskId: WRITE_PROD },
      ],
    } as unknown as MissionRecord;
    expect(await grounds.check(mission)).toEqual({ grounded: true, lost: [] });
  });
});
