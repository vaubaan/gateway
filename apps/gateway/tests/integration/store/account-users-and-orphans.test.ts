/**
 * The stored states of the authority chain (spec §2.2, §2.3): the users of an account,
 * "never alone", an account left without user, local groups. Every transition is one
 * conditional statement or one transaction. An account without user is no stored state: it
 * is derived on every read. `orphaned`, a former state of a mission, is never written:
 * migration 0007 keeps it out of the table.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MEMORY_PATH, openDb } from '../../../src/server/store/db.ts';
import type { Store } from '../../../src/server/store/index.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { MISSION_STATUSES } from '../../../src/server/store/repositories/enums.ts';
import { openTestStore, type TestStore } from '../../support/store/testing.ts';
import type { AccountRecord } from '../../../src/server/store/types.ts';
import { labelWith } from './mission-labels.ts';

describe('account users and orphan states in the store', () => {
  let t: TestStore;
  let store: Store;
  let ada: string;
  let bob: string;

  beforeEach(async () => {
    t = openTestStore();
    store = t.store;
    ada = (
      await store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 'a',
        email: 'ada@x',
      })
    ).id;
    bob = (
      await store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 'b',
        email: 'bob@x',
      })
    ).id;
  });
  afterEach(() => store.close());

  const connect = (firstUserId: string, credential: string | null = 'secret') =>
    store.accounts.create({ service: 'github', firstUserId, displayName: 'GitHub', credential });
  const statusOf = async (c: AccountRecord) => (await store.accounts.getById(c.id))?.status;
  const usersOf = async (c: AccountRecord) =>
    (await store.accountUsers.usersOf(c.id)).map((u) => [u.userId, u.active]);

  describe('accounts: their users', () => {
    it('the person who connects is the first user; others are added once, all equals', async () => {
      const c = await connect(ada);
      expect(await usersOf(c)).toEqual([[ada, true]]);
      t.clock.advance(1_000);
      expect(await store.accountUsers.add(c.id, bob)).toBe('added');
      expect(await store.accountUsers.add(c.id, bob)).toBe('already');
      expect(await usersOf(c)).toEqual([
        [ada, true],
        [bob, true],
      ]);
      expect(await store.accountUsers.isUser(c.id, bob)).toBe(true);
      expect(await store.accountUsers.accountIdsOf(bob)).toEqual([c.id]);
    });

    it('never takes the last active user away, in the same transaction as the write', async () => {
      const c = await connect(ada);
      expect(await store.accountUsers.remove(c.id, ada)).toBe('last-user');
      expect(await store.accountUsers.remove(c.id, bob)).toBe('not-a-user');
      await store.accountUsers.add(c.id, bob);
      // A deactivated user is no user: Ada is the last active one again.
      await store.users.markRemoved(bob);
      expect(await store.accountUsers.remove(c.id, ada)).toBe('last-user');
      expect(await store.accountUsers.remove(c.id, bob)).toBe('removed');
      expect(await usersOf(c)).toEqual([[ada, true]]);
    });

    it('an account none of whose users is active is without user: derived, never stored', async () => {
      const c = await connect(ada);
      const revoked = await connect(ada);
      await store.accounts.revoke(revoked.id);
      expect(await store.accountUsers.withoutUser()).toEqual([]);

      await store.users.markRemoved(ada);
      // The row stays, the status of the account too; only a revoked account is left out.
      expect(await usersOf(c)).toEqual([[ada, false]]);
      expect(await statusOf(c)).toBe('active');
      expect(await store.accountUsers.isUser(c.id, ada)).toBe(false);
      expect(await store.accountUsers.withoutUser()).toEqual([c.id]);

      // An administrator gives it a user; or the person comes back.
      await store.accountUsers.add(c.id, bob);
      expect(await store.accountUsers.withoutUser()).toEqual([]);
    });

    it('a Vaubaan account takes no other user than its person, and is never without user', async () => {
      const host = await store.accounts.create({
        service: 'vaubaan',
        firstUserId: ada,
        displayName: 'Vaubaan',
        credential: null,
        metadata: { credential_kind: 'host' },
      });
      expect(await store.accountUsers.add(host.id, bob)).toBe('host');
      expect(await usersOf(host)).toEqual([[ada, true]]);
      // Its person deactivated, it waits for them: never listed for an administrator.
      await store.users.markRemoved(ada);
      expect(await store.accountUsers.withoutUser()).toEqual([]);
    });

    it('markExpired expires a serving account and never a revoked one', async () => {
      const serving = await connect(ada);
      expect(await store.accounts.markExpired(serving.id)).toBe(true);
      expect(await statusOf(serving)).toBe('expired');
      expect(await store.accounts.markExpired(serving.id)).toBe(false);

      const revoked = await connect(ada);
      await store.accounts.revoke(revoked.id);
      expect(await store.accounts.markExpired(revoked.id)).toBe(false);
      expect(await statusOf(revoked)).toBe('revoked');
    });
  });

  describe('missions: `orphaned` is never stored (migration 0007, then the CHECK of 0075)', () => {
    const mission = async () => {
      const c = await connect(ada);
      return store.missions.create({
        name: 'm',
        creatorUserId: ada,
        accounts: [
          {
            accountId: c.id,
            labelIds: [
              labelWith(store, c.id, [
                {
                  riskId: 'github.code-read',
                  quota: 1,
                  rateLimit: 1,
                  rateWindowSeconds: 60,
                  gate: 'auto',
                },
              ]),
            ],
          },
        ],
      });
    };
    // Since 0075 the status is `active` or `revoked` only (a mission has no end, D3).
    const REFUSED = /CHECK constraint failed/;

    it('the repository has no way to write it', () => {
      expect(Object.keys(store.missions)).not.toContain('markOrphaned');
      // `setStatus` takes a `StoredMissionStatus`: the cast is what a caller would need.
      expect(MISSION_STATUSES).toEqual(['active', 'revoked']);
    });

    it('the table refuses the value on update and on insert, whoever writes it', async () => {
      const m = await mission();
      expect(() =>
        store.db.prepare("UPDATE missions SET status = 'orphaned' WHERE id = ?").run(m.id),
      ).toThrow(REFUSED);
      await expect(store.missions.setStatus(m.id, 'orphaned' as never)).rejects.toThrow(REFUSED);
      expect(() =>
        store.db
          .prepare(
            `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, created_at, updated_at)
             VALUES ('raw', 'raw', ?, 'orphaned', '2026-10-13T00:00:00.000Z', '2026-10-13T00:00:00.000Z', '2026-10-13T00:00:00.000Z')`,
          )
          .run(ada),
      ).toThrow(REFUSED);
      expect((await store.missions.getById(m.id))?.status).toBe('active');
      // The other statuses are written as before.
      expect((await store.missions.setStatus(m.id, 'revoked')).status).toBe('revoked');
    });

    it('resets the verdicts an earlier image stored, and leaves the other missions alone', () => {
      const db = openDb({ path: MEMORY_PATH });
      try {
        const shipped = loadMigrations();
        runMigrations(
          db,
          shipped.filter((m) => m.version < 7),
          t.clock,
        );
        const at = '2026-10-13T08:00:00.000Z';
        db.prepare(
          "INSERT INTO users (id, subject, email, status, created_at) VALUES ('u', 's', 'u@x', 'active', ?)",
        ).run(at);
        const insert = db.prepare(
          `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, created_at, updated_at, closed_at)
           VALUES (?, ?, 'u', ?, ?, ?, ?, ?)`,
        );
        insert.run('m-orphaned', 'orphaned by an earlier build', 'orphaned', at, at, at, at);
        insert.run('m-revoked', 'revoked', 'revoked', at, at, at, at);
        insert.run('m-expired', 'expired', 'expired', at, at, at, at);
        insert.run('m-active', 'active', 'active', at, at, at, null);

        runMigrations(db, shipped, t.clock);

        const rows = db
          .prepare<[], { id: string; status: string; closed_at: string | null }>(
            'SELECT id, status, closed_at FROM missions ORDER BY id',
          )
          .all();
        expect(rows).toEqual([
          { id: 'm-active', status: 'active', closed_at: null },
          // A mission that had ended is revoked by 0075: it never runs again.
          { id: 'm-expired', status: 'revoked', closed_at: at },
          // Back to `active`: every reader derives `orphaned` again if the grounds are still gone.
          { id: 'm-orphaned', status: 'active', closed_at: null },
          { id: 'm-revoked', status: 'revoked', closed_at: at },
        ]);
      } finally {
        db.close();
      }
    });
  });

  describe('groups: local groups', () => {
    it('createLocal creates a local group, and answers null for a name already held', async () => {
      const created = await store.groups.createLocal('platform');
      expect(created).toMatchObject({ name: 'platform', source: 'local' });
      expect(await store.groups.createLocal('platform')).toBeNull();
      await store.groups.getOrCreate('claimed', 'idp', 'idp');
      expect(await store.groups.createLocal('claimed')).toBeNull();
      expect((await store.groups.getByName('claimed'))?.source).toBe('idp');
    });

    it('a user’s groups are the IdP-sourced and the local ones together; a claim sync touches only the first', async () => {
      const group = (await store.groups.getOrCreate('github-admins', 'local', null)).id;
      await store.groups.addMember(group, bob);
      await store.groups.syncIdpMemberships(bob, ['dev', 'github-admins'], 'idp');
      const names = async () =>
        (await store.groups.groupsOf(bob)).map((g) => `${g.source}:${g.name}`);
      expect(await names()).toEqual(['idp:dev', 'local:github-admins']);
      await store.groups.syncIdpMemberships(bob, [], 'idp');
      expect(await names()).toEqual(['local:github-admins']);
    });
  });
});
