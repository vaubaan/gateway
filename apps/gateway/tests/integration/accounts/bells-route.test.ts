/**
 * Switching a bell of an account over HTTP (spec §2.3; intent "Choose which accounts ring my
 * bell"): `PUT /api/accounts/<id>/bells` and the account page's switch, over the real
 * composition root. A user switches; a non-user reads "not found" on both; the last bell lit,
 * someone else's bell off and a malformed body are refused; the form passes the guard of every
 * account form (session, origin, bootstrap operator) before anything is read.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SESSION_COOKIE } from '../../../src/server/auth';
import { sessionHeaders } from '../missions/support';
import { authorityRig, type AuthorityRig } from '../authority/support';

describe('PUT /api/accounts/<id>/bells and the account page switch', () => {
  let rig: AuthorityRig;

  beforeEach(async () => {
    rig = await authorityRig();
    const ada = await rig.actor(rig.ada);
    await rig.root.accounts.service.addUser(ada, rig.account.id, 'bob@example.com');
  });
  afterEach(async () => {
    await rig.close();
  });

  const url = () => `${rig.root.config.publicUrl.origin}/api/accounts/${rig.account.id}/bells`;
  async function put(user = rig.ada, body: unknown, extra: Record<string, string> = {}) {
    const headers = await sessionHeaders(rig.root, user, {
      'content-type': 'application/json',
      ...extra,
    });
    return rig.root.accounts.handlers.putBell(
      new Request(url(), { method: 'PUT', headers, body: JSON.stringify(body) }),
      rig.account.id,
    );
  }
  const lit = async () =>
    (await rig.root.authority.bells.bellsOf(rig.account))
      .filter((b) => b.bell)
      .map((b) => b.userId);

  async function postForm(headers: Headers, fields: [string, string][]) {
    headers.set('content-type', 'application/x-www-form-urlencoded');
    return rig.root.accounts.handlers.postBellForm(
      new Request(`${rig.root.config.publicUrl.origin}/accounts/${rig.account.id}/bells`, {
        method: 'POST',
        headers,
        body: new URLSearchParams(fields).toString(),
      }),
      rig.account.id,
    );
  }
  const stranger = () =>
    rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|dan',
      email: 'dan@example.com',
    });

  it('a user turns their bell off, then another lights it again; each switch is audited', async () => {
    const off = await put(rig.ada, { user_id: rig.ada.id, on: false });
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ user_id: rig.ada.id, on: false });
    expect(await lit()).toEqual([rig.bob.id]);

    const on = await put(rig.bob, { user_id: rig.ada.id, on: true });
    expect(on.status).toBe(200);
    expect((await lit()).sort()).toEqual([rig.ada.id, rig.bob.id].sort());
    expect((await rig.adminEntries('account-bell-set')).map((e) => e.user_id)).toEqual([
      rig.ada.id,
      rig.bob.id,
    ]);
  });

  it('refuses the last bell lit with a 409, someone else’s off and a malformed body; nothing written', async () => {
    await put(rig.bob, { user_id: rig.bob.id, on: false });
    const last = await put(rig.ada, { user_id: rig.ada.id, on: false });
    expect(last.status).toBe(409);
    expect(await last.json()).toMatchObject({ error: 'last-bell' });
    const dan = await stranger();
    for (const body of [
      { user_id: rig.bob.id, on: true, extra: 1 },
      { user_id: rig.bob.id },
      { user_id: rig.bob.id, on: 'yes' },
      { user_id: dan.id, on: true },
      ['not', 'an', 'object'],
    ]) {
      expect((await put(rig.ada, body)).status).toBe(400);
    }
    await put(rig.ada, { user_id: rig.bob.id, on: true });
    expect((await put(rig.ada, { user_id: rig.bob.id, on: false })).status).toBe(400);
    expect((await lit()).sort()).toEqual([rig.ada.id, rig.bob.id].sort());
  });

  it('answers "not found" to a non-user, on the API and the form, as to an account that does not exist', async () => {
    const dan = await stranger();
    expect((await put(dan, { user_id: rig.ada.id, on: true })).status).toBe(404);
    const posted = await postForm(await sessionHeaders(rig.root, dan), [
      ['user_id', rig.ada.id],
      ['on', '0'],
    ]);
    expect(posted.status).toBe(404);
    const missing = await rig.root.accounts.handlers.putBell(
      new Request(url(), {
        method: 'PUT',
        headers: await sessionHeaders(rig.root, rig.ada, { 'content-type': 'application/json' }),
        body: JSON.stringify({ user_id: rig.ada.id, on: false }),
      }),
      'no-such-account',
    );
    expect(missing.status).toBe(404);
    expect((await lit()).sort()).toEqual([rig.ada.id, rig.bob.id].sort());
  });

  it('the form passes the guard of every account form: session, origin, bootstrap operator', async () => {
    const fields: [string, string][] = [
      ['user_id', rig.ada.id],
      ['on', '0'],
    ];
    const noSession = new Headers({ origin: rig.root.config.publicUrl.origin });
    expect((await postForm(noSession, fields)).status).toBe(401);
    const noOrigin = await sessionHeaders(rig.root, rig.ada);
    noOrigin.delete('origin');
    expect((await postForm(noOrigin, fields)).status).toBe(403);
    const foreign = await sessionHeaders(rig.root, rig.ada, { origin: 'https://evil.example' });
    expect((await postForm(foreign, fields)).status).toBe(403);
    const session = await rig.root.auth.sessions.create({ kind: 'bootstrap' });
    const bootstrap = new Headers({
      cookie: `${SESSION_COOKIE}=${session.id}`,
      origin: rig.root.config.publicUrl.origin,
    });
    expect((await postForm(bootstrap, fields)).status).toBe(403);
    expect((await lit()).sort()).toEqual([rig.ada.id, rig.bob.id].sort());
  });

  it('the page’s switch saves and goes back to the account with a notice; the last bell reads a notice too', async () => {
    const response = await postForm(await sessionHeaders(rig.root, rig.ada), [
      ['user_id', rig.ada.id],
      ['on', '0'],
    ]);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toMatch(
      new RegExp(`^/accounts/${rig.account.id}\\?notice=`),
    );
    expect(await lit()).toEqual([rig.bob.id]);
    const refused = await postForm(await sessionHeaders(rig.root, rig.bob), [
      ['user_id', rig.bob.id],
      ['on', '0'],
    ]);
    expect(refused.status).toBe(303);
    expect(await lit()).toEqual([rig.bob.id]);
  });
});
