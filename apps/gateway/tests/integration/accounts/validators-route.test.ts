/**
 * Naming who answers an account's requests over HTTP (spec §3.6; intent "Choose who answers
 * the requests on my account"): `PUT /api/accounts/<id>/validators` and the account page's
 * form, over the real composition root. An owner names owners, or every owner again; a
 * non-owner reads "not found" on both; a stranger named, nobody named or a malformed body is
 * refused; the form passes the guard of every account form (session, origin, bootstrap
 * operator) before anything is read.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SESSION_COOKIE } from '../../../src/server/auth';
import { sessionHeaders } from '../missions/support';
import { authorityRig, type AuthorityRig } from '../authority/support';

describe('PUT /api/accounts/<id>/validators and the account page form', () => {
  let rig: AuthorityRig;

  beforeEach(async () => {
    rig = await authorityRig();
    const ada = await rig.actor(rig.ada);
    await rig.root.shares.service.share(ada, rig.account.id, {
      target: { kind: 'user', email: 'bob@example.com' },
    });
  });
  afterEach(async () => {
    await rig.close();
  });

  const url = () => `${rig.root.config.publicUrl.origin}/api/accounts/${rig.account.id}/validators`;
  async function put(user = rig.ada, body: unknown, extra: Record<string, string> = {}) {
    const headers = await sessionHeaders(rig.root, user, {
      'content-type': 'application/json',
      ...extra,
    });
    return rig.root.accounts.handlers.putValidators(
      new Request(url(), { method: 'PUT', headers, body: JSON.stringify(body) }),
      rig.account.id,
    );
  }
  const named = () => rig.root.store.accountValidators.namedOf(rig.account.id);

  /** The account page's form, posted with `headers` (a session and the origin by default). */
  async function postForm(headers: Headers, fields: [string, string][]) {
    headers.set('content-type', 'application/x-www-form-urlencoded');
    return rig.root.accounts.handlers.postValidatorsForm(
      new Request(`${rig.root.config.publicUrl.origin}/accounts/${rig.account.id}/validators`, {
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

  it('an owner names some owners, then every owner again; each naming is audited', async () => {
    const response = await put(rig.ada, { user_ids: [rig.bob.id] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ validators: [rig.bob.id] });
    expect(await named()).toEqual([rig.bob.id]);

    const again = await put(rig.bob, { all_owners: true });
    expect(await again.json()).toEqual({ validators: null });
    expect(await named()).toEqual([]);
    expect((await rig.adminEntries('account-validators-set')).map((e) => e.user_id)).toEqual([
      rig.ada.id,
      rig.bob.id,
    ]);
  });

  it('refuses a stranger named, nobody named and a malformed body; nothing is written', async () => {
    const dan = await stranger();
    for (const body of [
      { user_ids: [dan.id] },
      { user_ids: [] },
      { user_ids: [rig.ada.id], all_owners: true },
      { all_owners: false },
      ['not', 'an', 'object'],
    ]) {
      const response = await put(rig.ada, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: 'invalid-input' });
    }
    expect(await named()).toEqual([]);
  });

  it('answers "not found" to a non-owner, on the API and the form, as to an account that does not exist', async () => {
    const dan = await stranger();
    const response = await put(dan, { user_ids: [rig.ada.id] });
    expect(response.status).toBe(404);
    const posted = await postForm(await sessionHeaders(rig.root, dan), [['user_id', rig.ada.id]]);
    expect(posted.status).toBe(404);
    const missing = await rig.root.accounts.handlers.putValidators(
      new Request(url(), {
        method: 'PUT',
        headers: await sessionHeaders(rig.root, rig.ada, { 'content-type': 'application/json' }),
        body: JSON.stringify({ all_owners: true }),
      }),
      'no-such-account',
    );
    expect(missing.status).toBe(404);
    expect(await named()).toEqual([]);
  });

  it('the form refuses a stranger named, as the API does: a notice, nothing written', async () => {
    const dan = await stranger();
    const response = await postForm(await sessionHeaders(rig.root, rig.ada), [['user_id', dan.id]]);
    expect(response.status).toBe(303);
    expect(await named()).toEqual([]);
  });

  it('the form passes the guard of every account form: session, origin, bootstrap operator', async () => {
    const fields: [string, string][] = [['user_id', rig.bob.id]];
    const noSession = new Headers({ origin: rig.root.config.publicUrl.origin });
    expect((await postForm(noSession, fields)).status).toBe(401);
    const noOrigin = await sessionHeaders(rig.root, rig.ada);
    noOrigin.delete('origin');
    expect((await postForm(noOrigin, fields)).status).toBe(403);
    const foreign = await sessionHeaders(rig.root, rig.ada, { origin: 'https://evil.example' });
    expect((await postForm(foreign, fields)).status).toBe(403);
    // The bootstrap operator configures the instance and owns nothing.
    const session = await rig.root.auth.sessions.create({ kind: 'bootstrap' });
    const bootstrap = new Headers({
      cookie: `${SESSION_COOKIE}=${session.id}`,
      origin: rig.root.config.publicUrl.origin,
    });
    expect((await postForm(bootstrap, fields)).status).toBe(403);
    expect(await named()).toEqual([]);
  });

  it('refuses a post from another site before reading it', async () => {
    const response = await put(
      rig.ada,
      { user_ids: [rig.bob.id] },
      { origin: 'https://evil.example' },
    );
    expect(response.status).toBe(403);
    expect(await named()).toEqual([]);
  });

  it('the page’s form saves the owners ticked and goes back to the account with a notice', async () => {
    const response = await postForm(await sessionHeaders(rig.root, rig.ada), [
      ['user_id', rig.ada.id],
    ]);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toMatch(
      new RegExp(`^/accounts/${rig.account.id}\\?notice=`),
    );
    expect(await named()).toEqual([rig.ada.id]);
  });
});
