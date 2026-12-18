/**
 * The operator deactivates a user (ADR operator-deactivates-a-user; spec §2.3
 * "creator removed from the IdP"): offboarding on the instance, without the
 * identity provider. Run on the real composition root (`:memory:` store,
 * simulated IdP, the instance's HTTP surface) with a user who holds one of
 * everything: a web session, a platform management mission on their Vaubaan
 * account with an agent holding its key, a mission that agent issued, a key he
 * made on a colleague's mission, a local-group membership, an account of their
 * own, of which he is the only user.
 *
 * What must hold afterwards, each read where the product reads it:
 * the session is nobody, the sign-in is refused, no mission is touched — the one
 * his agent issued on Ada's account keeps serving, and so does every key, the one
 * he made on the colleague's mission included (a key is a name, not a person; A3)
 * — while his platform mission can do nothing more: its Vaubaan account has no
 * active user left to act for. The account left without user is the operator's
 * to give a user, and every act has its entry.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { letReach } from '../../support/missions/reach';

import { LOGIN_COOKIE, SESSION_COOKIE } from '../../../src/server/auth';
import type { UserRecord } from '../../../src/server/store/types';
import { UserAdminError, USERS_PAGE } from '../../../src/server/users';
import {
  ADA,
  BOB,
  bearer,
  draftOn,
  EXECUTION_URL,
  openVaubaanRig,
  OPS,
  PUBLIC_URL,
  toolsList,
  type Agent,
  type Browser,
  type VaubaanRig,
} from '../vaubaan/support';

/** The clock is the system's: a session opened in the very millisecond of a deactivation is refused. */
const nextMillisecond = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('deactivating a user: sessions end, keys and missions stay', () => {
  let rig: VaubaanRig;
  let ops: UserRecord;
  let bob: UserRecord;
  let bobBrowser: Browser;
  let agent: Agent;
  let missionId: string;
  let missionToken: string;
  let ownAccountId: string;
  /** Ada's mission Bob is a teammate of, and the key he generated there. */
  let teamMissionId: string;
  let memberTokenPrefix: string;
  const operator = () => ({ actorId: ops.id, userId: ops.id });

  beforeEach(async () => {
    rig = await openVaubaanRig();
    ops = await rig.browser().signIn(OPS);
    bob = rig.seeded.bob;
    // Ada adds Bob as a user of her GitHub account: the authority his mission rests on.
    await rig.root.accounts.service.addUser(
      await rig.actor(rig.seeded.ada),
      rig.seeded.github.account.id,
      bob.email,
    );
    // A web session, a platform mission with its agent, a mission that agent issued.
    bobBrowser = rig.browser();
    await bobBrowser.signIn(BOB);
    agent = await rig.agentOf(BOB);
    const issued = await agent.call<{
      mission: { mission_id: string };
      token: { secret: string };
    }>('issue_mission', draftOn(rig.seeded.github.account.id, ['code']));
    if (issued.isError) throw new Error(`issue refused: ${issued.text}`);
    missionId = issued.data.mission.mission_id;
    missionToken = issued.data.token.secret;
    // A local group, and an account Bob is the only user of.
    const team = await rig.root.groups.service.create(ops.id, 'reviewers');
    await rig.root.groups.service.addMember(ops.id, team.id, bob.email);
    const own = await rig.root.store.accounts.create({
      service: 'github',
      firstUserId: bob.id,
      displayName: 'Bob’s GitHub',
      credential: null,
    });
    ownAccountId = own.id;
    // A mission of Ada that Bob reaches, with a key Bob made.
    const adas = await rig.root.missions.service.issue(
      rig.seeded.ada,
      draftOn(rig.seeded.github.account.id, ['infra']) as never,
    );
    if (!adas.ok) throw new Error('Ada’s issuance was refused');
    teamMissionId = adas.mission.id;
    await letReach(rig.root.store, teamMissionId, bob.id);
    const generated = await rig.root.missions.tokens.createToken(bob, teamMissionId, 'Bob laptop');
    if (!generated.ok) throw new Error('create refused');
    memberTokenPrefix = generated.token.prefix;
  });
  afterEach(async () => {
    await agent.close().catch(() => undefined);
    await rig.close();
  });

  const sessionOf = (browser: Browser) =>
    rig.root.auth.authenticator.authenticate(
      new Headers({ cookie: `${SESSION_COOKIE}=${browser.cookies.get(SESSION_COOKIE) ?? ''}` }),
    );

  async function memberTokenStatus(): Promise<string | undefined> {
    const tokens = await rig.root.store.missions.listTokens(teamMissionId);
    return tokens.find((token) => token.prefix === memberTokenPrefix)?.status;
  }

  async function executionSays(token: string): Promise<string> {
    const response = await toolsList(rig, EXECUTION_URL, bearer(token));
    if (response.status !== 200) return `http-${response.status}`;
    const body = (await response.json()) as { error?: { data?: { code?: string } } };
    return body.error?.data?.code ?? 'ok';
  }

  it('before: everything Bob holds works', async () => {
    expect((await sessionOf(bobBrowser))?.kind).toBe('user');
    expect(await executionSays(missionToken)).toBe('ok');
    expect(await executionSays(agent.token)).toBe('ok');
    expect(await memberTokenStatus()).toBe('active');
  });

  it('ends the sessions and the authority at once, revokes no key, touches no mission, and audits each', async () => {
    const done = await rig.root.users.service.deactivate(operator(), bob.id);
    expect(done).toMatchObject({
      user: { id: bob.id, status: 'removed' },
      groupsLeft: ['reviewers'],
      // His own account (a Vaubaan account is its person's own: never offered to another).
      withoutUser: 1,
    });
    expect(done).not.toHaveProperty('orphaned');

    // ── The human session is nobody, and its row is gone at the first look ──
    expect(await sessionOf(bobBrowser)).toBeNull();

    // ── The platform agent can do nothing more: no active user left on its Vaubaan account ──
    const listed = await agent.call('list_my_missions', {});
    expect(listed.isError).toBe(true);
    expect(listed.text).toContain('account-unavailable');
    // ── The key he made on Ada's mission is a name, not him: it stays ──
    expect(await memberTokenStatus()).toBe('active');

    // ── The mission his agent issued on Ada's account: untouched, it serves ──
    expect(await executionSays(missionToken)).toBe('ok');
    expect((await rig.root.store.missions.getById(missionId))?.status).toBe('active');

    // ── Groups and accounts ──
    expect(await rig.root.store.groups.groupsOf(bob.id)).toEqual([]);
    expect((await rig.root.store.accounts.getById(ownAccountId))?.status).toBe('active');
    expect((await rig.root.accounts.service.listWithoutUser()).map((v) => v.account.id)).toContain(
      ownAccountId,
    );

    // ── Nobody adds them as a user any more ──
    await expect(
      rig.root.accounts.service.addUser(
        await rig.actor(rig.seeded.ada),
        rig.seeded.github.account.id,
        bob.email,
      ),
    ).rejects.toMatchObject({ code: 'user-unknown' });

    // ── Every effect has its entry, in the operator's name ──
    expect(await rig.adminEntries('user-deactivated')).toMatchObject([
      {
        user_id: ops.id,
        object: { type: 'user', id: bob.id },
        before: { status: 'active', email: bob.email },
        after: { status: 'removed', groups_left: ['reviewers'] },
      },
    ]);
    // ── No mission was stopped nor written on ──
    expect(await rig.adminEntries('mission-orphaned')).toEqual([]);
    expect(await rig.adminEntries('mission-revoked')).toEqual([]);
  });

  it('refuses the sign-in of a deactivated user although the identity provider vouches for them', async () => {
    const deactivated = (await rig.root.users.service.deactivate(operator(), bob.id)).user;
    const browser = rig.browser();
    const response = await browser.navigate('/auth/login?return_to=/missions', BOB);
    expect(response.headers.get('location')).toBe('/login?error=account-deactivated');
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(browser.cookies.has(LOGIN_COOKIE)).toBe(false);
    // Nothing of the attempt was written: status, last sign-in and groups are as they were.
    expect(await rig.root.store.users.getById(bob.id)).toEqual(deactivated);
    expect(rig.logs.some((line) => line.includes('account-deactivated'))).toBe(true);
    // A new platform mission is impossible too: a deactivated person holds nothing.
    await expect(rig.agentOf(BOB)).rejects.toThrow();
  });

  it('reactivation: the user signs in again and his platform agent acts for him again; what was closed stays closed', async () => {
    await rig.root.users.service.deactivate(operator(), bob.id);
    expect(await executionSays(missionToken)).toBe('ok');
    expect((await agent.call('list_my_missions', {})).isError).toBe(true);
    const back = await rig.root.users.service.reactivate(operator(), bob.id);
    expect(back).toMatchObject({ user: { id: bob.id, status: 'active' } });
    expect(back).not.toHaveProperty('restored');

    // He is the user of his Vaubaan account again: the platform agent acts for him, same token.
    expect(await executionSays(missionToken)).toBe('ok');
    expect((await agent.call('list_my_missions', {})).isError).toBe(false);
    expect(await rig.adminEntries('mission-restored')).toEqual([]);
    expect(await rig.adminEntries('user-reactivated')).toMatchObject([
      { user_id: ops.id, object: { type: 'user', id: bob.id }, after: { status: 'active' } },
    ]);

    // The session opened before the deactivation is not reopened…
    expect(await sessionOf(bobBrowser)).toBeNull();
    // …the key he made on Ada's mission never stopped…
    expect(await memberTokenStatus()).toBe('active');
    // …the local group does not come back by itself.
    expect(await rig.root.store.groups.groupsOf(bob.id)).toEqual([]);

    // Reactivated, he counts as a user of his account again: it is no longer without user.
    expect(await rig.root.store.accountUsers.withoutUser()).not.toContain(ownAccountId);
    const own = (await rig.root.store.accounts.getById(ownAccountId))!;
    expect((await rig.root.missions.authority.authorityOf(bob, own)).basis).toBe('user');

    // A new sign-in is a new session.
    await nextMillisecond();
    const browser = rig.browser();
    await browser.signIn(BOB);
    expect((await sessionOf(browser))?.kind).toBe('user');
  });

  it('an account a deactivation left without user is the operator’s to give a user', async () => {
    await rig.root.users.service.deactivate(operator(), bob.id);
    const given = await rig.root.accounts.service.giveUser(ops.id, ownAccountId, ADA.email);
    expect(given).toMatchObject({ id: ownAccountId, status: 'active' });
    expect(await rig.root.store.accountUsers.isUser(ownAccountId, rig.seeded.ada.id)).toBe(true);
    expect(await rig.root.store.accountUsers.withoutUser()).not.toContain(ownAccountId);
  });

  it('refuses what makes no sense, and writes nothing then', async () => {
    const { service } = rig.root.users;
    await expect(service.deactivate(operator(), ops.id)).rejects.toMatchObject({
      code: 'cannot-deactivate-self',
    });
    await expect(service.deactivate(operator(), 'no-such-user')).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(service.reactivate(operator(), bob.id)).rejects.toMatchObject({
      code: 'not-deactivated',
    });
    expect(await rig.adminEntries('user-deactivated')).toEqual([]);
    expect((await rig.root.store.users.getById(ops.id))?.status).toBe('active');

    await service.deactivate(operator(), bob.id);
    await expect(service.deactivate(operator(), bob.id)).rejects.toBeInstanceOf(UserAdminError);
    expect(await rig.adminEntries('user-deactivated')).toHaveLength(1);
    await expect(service.reactivate(operator(), 'no-such-user')).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  /** Makes the group step of a deactivation (and of a reactivation) fail until restored. */
  function failGroups(): () => void {
    const groups = rig.root.store.groups;
    const original = groups.removeAllMemberships.bind(groups);
    groups.removeAllMemberships = async () => {
      throw new Error('groups unavailable');
    };
    return () => {
      groups.removeAllMemberships = original;
    };
  }

  it('closes everything it can when one step fails, then reports the failure: the audit entry and the settlement do not depend on the groups', async () => {
    const restore = failGroups();
    try {
      await expect(rig.root.users.service.deactivate(operator(), bob.id)).rejects.toThrow(
        'groups unavailable',
      );
    } finally {
      restore();
    }
    // The user is deactivated and everything else was closed.
    expect((await rig.root.store.users.getById(bob.id))?.status).toBe('removed');
    expect(await rig.root.store.accountUsers.withoutUser()).toContain(ownAccountId);
    expect(await rig.adminEntries('user-deactivated')).toMatchObject([
      { after: { status: 'removed', groups_left: [] } },
    ]);
    expect(await rig.adminEntries('mission-orphaned')).toEqual([]);
    expect(await executionSays(missionToken)).toBe('ok');
    expect(rig.logs.some((line) => line.includes('not everything they held was closed'))).toBe(
      true,
    );
  });

  it('what a half-failed deactivation left open is closed before the user is active again', async () => {
    const restore = failGroups();
    try {
      await expect(rig.root.users.service.deactivate(operator(), bob.id)).rejects.toThrow(
        'groups unavailable',
      );
    } finally {
      restore();
    }
    // The membership is still there: dead only because Bob is not active.
    expect(await rig.root.store.groups.groupsOf(bob.id)).not.toEqual([]);

    const back = await rig.root.users.service.reactivate(operator(), bob.id);

    expect(back.user.status).toBe('active');
    // Bob is active again and the membership did not come back with him.
    expect(await rig.root.store.groups.groupsOf(bob.id)).toEqual([]);
  });

  it('a reactivation that cannot close what was left open does not happen', async () => {
    await rig.root.users.service.deactivate(operator(), bob.id);
    const restore = failGroups();
    try {
      await expect(rig.root.users.service.reactivate(operator(), bob.id)).rejects.toThrow(
        'groups unavailable',
      );
    } finally {
      restore();
    }
    expect((await rig.root.store.users.getById(bob.id))?.status).toBe('removed');
    expect(await rig.adminEntries('user-reactivated')).toEqual([]);
    // Once the store answers again, the operator's second attempt goes through.
    expect((await rig.root.users.service.reactivate(operator(), bob.id)).user.status).toBe(
      'active',
    );
  });

  it('the bootstrap operator may deactivate anyone, an operator included', async () => {
    const done = await rig.root.users.service.deactivate(
      { actorId: 'bootstrap', userId: null },
      ops.id,
    );
    expect(done.user.status).toBe('removed');
  });

  describe('over HTTP: operator only, origin-checked', () => {
    const post = (path: string, headers: Record<string, string>) =>
      new Request(`${PUBLIC_URL}${path}`, { method: 'POST', headers });
    const cookieOf = (browser: Browser) =>
      `${SESSION_COOKIE}=${browser.cookies.get(SESSION_COOKIE) ?? ''}`;

    it('an operator deactivates and lands on the Users page with what happened', async () => {
      const opsBrowser = rig.browser();
      await opsBrowser.signIn(OPS);
      const response = await rig.root.users.handlers.deactivate(
        post(`${USERS_PAGE}/${bob.id}/deactivate`, {
          cookie: cookieOf(opsBrowser),
          origin: PUBLIC_URL,
        }),
        bob.id,
      );
      expect(response.status).toBe(303);
      expect(response.headers.get('location')).toMatch(/^\/admin\/users\?notice=/);
      expect((await rig.root.store.users.getById(bob.id))?.status).toBe('removed');

      const again = await rig.root.users.handlers.reactivate(
        post(`${USERS_PAGE}/${bob.id}/reactivate`, {
          cookie: cookieOf(opsBrowser),
          origin: PUBLIC_URL,
        }),
        bob.id,
      );
      expect(again.status).toBe(303);
      expect((await rig.root.store.users.getById(bob.id))?.status).toBe('active');
    });

    it('refuses a plain user, no origin and no session; nobody is deactivated', async () => {
      const ada = rig.browser();
      await ada.signIn(ADA);
      const opsBrowser = rig.browser();
      await opsBrowser.signIn(OPS);
      const attempts: [string, Record<string, string>, number][] = [
        ['a plain user', { cookie: cookieOf(ada), origin: PUBLIC_URL }, 403],
        ['no origin', { cookie: cookieOf(opsBrowser) }, 403],
        ['no session', { origin: PUBLIC_URL }, 401],
      ];
      for (const [name, headers, status] of attempts) {
        const response = await rig.root.users.handlers.deactivate(
          post(`${USERS_PAGE}/${bob.id}/deactivate`, headers),
          bob.id,
        );
        expect(response.status, name).toBe(status);
      }
      expect((await rig.root.store.users.getById(bob.id))?.status).toBe('active');
      expect(await rig.adminEntries('user-deactivated')).toEqual([]);
    });
  });
});
