/**
 * The HTTP acts of the feature, as a browser form posts them: add, remove and leave the
 * users of an account, the operator's local groups, and the user the operator gives to an
 * account left without one. Each answers a redirect whose `?notice=<id>` names a one-time
 * notice — never text in the URL.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SESSION_COOKIE } from '../../../src/server/auth';
import { NOTICE_PARAM } from '../../../src/server/accounts';
import type { Notice } from '../../../src/server/notices';
import type { UserRecord } from '../../../src/server/store/types';
import { authorityRig, READ, type AuthorityRig } from './support';

const PUBLIC_URL = 'https://gateway.example.com';

describe('account users, groups and the user given by the operator, over HTTP', () => {
  let rig: AuthorityRig;

  beforeEach(async () => {
    rig = await authorityRig();
  });
  afterEach(async () => {
    await rig.close();
  });

  async function sessionOf(user: UserRecord): Promise<string> {
    const session = await rig.root.auth.sessions.create({
      kind: 'user',
      userId: user.id,
      login: { email: user.email, groups: [] },
    });
    return session.id;
  }

  /** A same-origin form POST; `fields` may repeat a name (the missions confirmed). */
  function form(path: string, sessionId: string, fields: readonly (readonly [string, string])[]) {
    return new Request(`${PUBLIC_URL}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: PUBLIC_URL,
        cookie: `${SESSION_COOKIE}=${sessionId}`,
      },
      body: new URLSearchParams(fields.map(([k, v]) => [k, v])).toString(),
    });
  }

  /** The landing path and the notice the redirect left for that session. */
  async function landing(
    response: Response,
    sessionId: string,
  ): Promise<{ path: string; notice: Notice | null }> {
    expect(response.status).toBe(303);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const url = new URL(response.headers.get('location') ?? '', PUBLIC_URL);
    const id = url.searchParams.get(NOTICE_PARAM);
    // The URL carries the opaque id only.
    expect([...url.searchParams.keys()]).toEqual([NOTICE_PARAM]);
    return { path: url.pathname, notice: await rig.root.accounts.notices.take(sessionId, id) };
  }

  const users = async () =>
    (await rig.root.store.accountUsers.usersOf(rig.account.id)).map((u) => u.userId);

  describe('POST /accounts/<id>/users', () => {
    it('adds a person by email: they use the account as its first user does', async () => {
      const ada = await sessionOf(rig.ada);
      const response = await rig.root.accounts.handlers.addUser(
        form(`/accounts/${rig.account.id}/users`, ada, [['email', 'bob@example.com']]),
        rig.account.id,
      );
      const { path, notice } = await landing(response, ada);
      expect(path).toBe(`/accounts/${rig.account.id}`);
      expect(notice).toMatchObject({
        tone: 'success',
        title: 'bob@example.com is a user of this account',
      });
      expect(await users()).toEqual([rig.ada.id, rig.bob.id]);
      expect((await rig.adminEntries('account-user-added')).at(-1)).toMatchObject({
        user_id: rig.ada.id,
        object: { type: 'account', id: rig.account.id },
      });
      // Bob, a user now, adds someone in turn.
      const bob = await sessionOf(rig.bob);
      const again = await landing(
        await rig.root.accounts.handlers.addUser(
          form(`/accounts/${rig.account.id}/users`, bob, [['email', 'ops@example.com']]),
          rig.account.id,
        ),
        bob,
      );
      expect(again.notice?.tone).toBe('success');
      expect(await users()).toEqual([rig.ada.id, rig.bob.id, rig.operator.id]);
    });

    it('refuses an email nobody signed in with, and lands back on the users', async () => {
      const ada = await sessionOf(rig.ada);
      const { path, notice } = await landing(
        await rig.root.accounts.handlers.addUser(
          form(`/accounts/${rig.account.id}/users`, ada, [['email', 'nobody@example.com']]),
          rig.account.id,
        ),
        ada,
      );
      expect(path).toBe(`/accounts/${rig.account.id}`);
      expect(notice).toMatchObject({ tone: 'danger', title: 'Not added' });
      expect(await users()).toEqual([rig.ada.id]);
    });

    it('tells someone who is not a user that the account does not exist', async () => {
      const bob = await sessionOf(rig.bob);
      const { path, notice } = await landing(
        await rig.root.accounts.handlers.addUser(
          form(`/accounts/${rig.account.id}/users`, bob, [['email', 'bob@example.com']]),
          rig.account.id,
        ),
        bob,
      );
      expect(path).toBe('/accounts');
      expect(notice).toMatchObject({ tone: 'danger', title: 'Not added' });
      expect(await users()).toEqual([rig.ada.id]);
    });
  });

  describe('removing a user and leaving', () => {
    it('removes another user; their missions on the account keep serving, out of their reach', async () => {
      await rig.root.accounts.service.addUser(
        await rig.actor(rig.ada),
        rig.account.id,
        'bob@example.com',
      );
      const mission = await rig.issueFor(rig.bob, [READ]);
      const ada = await sessionOf(rig.ada);
      const { path, notice } = await landing(
        await rig.root.accounts.handlers.removeUser(
          form(`/accounts/${rig.account.id}/users/${rig.bob.id}/remove`, ada, []),
          rig.account.id,
          rig.bob.id,
        ),
        ada,
      );
      expect(path).toBe(`/accounts/${rig.account.id}`);
      expect(notice).toMatchObject({ tone: 'success', title: 'User removed' });
      expect(await users()).toEqual([rig.ada.id]);
      expect(notice?.lines[0]).toContain('no longer reach');
      expect(await rig.statusOf(mission)).toBe('active');
      expect((await rig.read(mission)).result).toBeDefined();
      expect(await rig.root.missions.service.get(rig.bob, mission.mission.id)).toBeNull();
    });

    it('refuses to remove or let leave the last user, and changes nothing', async () => {
      const ada = await sessionOf(rig.ada);
      const removed = await landing(
        await rig.root.accounts.handlers.removeUser(
          form(`/accounts/${rig.account.id}/users/${rig.ada.id}/remove`, ada, []),
          rig.account.id,
          rig.ada.id,
        ),
        ada,
      );
      expect(removed.notice).toMatchObject({ tone: 'danger', title: 'Not removed' });
      expect(removed.notice?.lines[0]).toContain('last user');
      const left = await landing(
        await rig.root.accounts.handlers.leave(
          form(`/accounts/${rig.account.id}/leave`, ada, []),
          rig.account.id,
        ),
        ada,
      );
      expect(left.notice).toMatchObject({ tone: 'danger', title: 'Not left' });
      expect(await users()).toEqual([rig.ada.id]);
    });

    it('lets a user leave while another stays, and lands them on their accounts', async () => {
      await rig.root.accounts.service.addUser(
        await rig.actor(rig.ada),
        rig.account.id,
        'bob@example.com',
      );
      const ada = await sessionOf(rig.ada);
      const { path, notice } = await landing(
        await rig.root.accounts.handlers.leave(
          form(`/accounts/${rig.account.id}/leave`, ada, []),
          rig.account.id,
        ),
        ada,
      );
      expect(path).toBe('/accounts');
      expect(notice).toMatchObject({ tone: 'success', title: 'You left the account' });
      expect(await users()).toEqual([rig.bob.id]);
    });
  });

  describe('Administration', () => {
    it('creates a local group, adds and removes a member: a group gives nothing on an account', async () => {
      const ops = await sessionOf(rig.operator);
      const { groups } = rig.root;

      const created = await landing(
        await groups.handlers.create(form('/admin/groups/create', ops, [['name', 'depot-admins']])),
        ops,
      );
      expect(created).toMatchObject({
        path: '/admin/groups',
        notice: { tone: 'success', title: 'Team “depot-admins” created' },
      });
      const group = (await rig.root.store.groups.getByName('depot-admins'))!;

      const added = await landing(
        await groups.handlers.addMember(
          form(`/admin/groups/${group.id}/members`, ops, [['email', 'bob@example.com']]),
          group.id,
        ),
        ops,
      );
      expect(added.notice?.title).toBe('bob@example.com added to “depot-admins”');
      expect(await rig.root.accounts.service.isUser(await rig.actor(rig.bob), rig.account)).toBe(
        false,
      );

      const removed = await landing(
        await groups.handlers.removeMember(
          form(`/admin/groups/${group.id}/members/${rig.bob.id}/remove`, ops, []),
          group.id,
          rig.bob.id,
        ),
        ops,
      );
      expect(removed.notice?.title).toBe('bob@example.com removed from “depot-admins”');
    });

    it('gives a user to an account left without one, and to no other', async () => {
      const ops = await sessionOf(rig.operator);
      const give = (email: string) =>
        rig.root.accounts.handlers.giveUser(
          form(`/admin/accounts/${rig.account.id}/give-user`, ops, [['email', email]]),
          rig.account.id,
        );

      const refused = await landing(await give('bob@example.com'), ops);
      expect(refused).toMatchObject({
        path: '/admin',
        notice: { tone: 'danger', title: 'No user given' },
      });
      expect(await users()).toEqual([rig.ada.id]);

      await rig.root.users.service.deactivate(
        { actorId: rig.operator.id, userId: rig.operator.id },
        rig.ada.id,
      );
      expect(await rig.root.accounts.service.listWithoutUser()).toHaveLength(1);
      const given = await landing(await give('bob@example.com'), ops);
      expect(given).toMatchObject({
        path: '/admin',
        notice: { tone: 'success', title: 'Depot main has a user again' },
      });
      expect(await rig.root.store.accountUsers.isUser(rig.account.id, rig.bob.id)).toBe(true);
      expect(await rig.root.accounts.service.listWithoutUser()).toEqual([]);
      expect((await rig.adminEntries('account-user-added')).at(-1)?.user_id).toBe(rig.operator.id);
    });

    it('lets the bootstrap operator keep groups too, audited under the bootstrap actor', async () => {
      const session = await rig.root.auth.sessions.create({ kind: 'bootstrap' });
      const response = await rig.root.groups.handlers.create(
        form('/admin/groups/create', session.id, [['name', 'early']]),
      );
      expect((await landing(response, session.id)).notice?.tone).toBe('success');
      expect((await rig.adminEntries('group-created'))[0]?.user_id).toBe('bootstrap');
    });

    it('refuses a plain user on every operator act', async () => {
      const bob = await sessionOf(rig.bob);
      const { groups, accounts } = rig.root;
      const refusals = [
        await groups.handlers.create(form('/admin/groups/create', bob, [['name', 'mine']])),
        await groups.handlers.addMember(form('/admin/groups/x/members', bob, []), 'x'),
        await groups.handlers.removeMember(
          form('/admin/groups/x/members/y/remove', bob, []),
          'x',
          'y',
        ),
        await accounts.handlers.giveUser(
          form(`/admin/accounts/${rig.account.id}/give-user`, bob, [['email', 'bob@example.com']]),
          rig.account.id,
        ),
      ];
      expect(refusals.map((r) => r.status)).toEqual([403, 403, 403, 403]);
      expect(await rig.root.store.groups.list()).toEqual([]);
      expect(await users()).toEqual([rig.ada.id]);
    });
  });
});
