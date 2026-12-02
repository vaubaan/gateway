/**
 * How long a web session lasts, on a real instance (spec §6; amendment 2026-12-02 of ADR
 * oidc-relying-party-and-web-session): the composition root on the `:memory:` store, the
 * Setup handler driven with real requests and web sessions, a manual clock.
 *
 * What is pinned: 24 hours by default, an hour without use no longer ends a session; an
 * administrator's lifetime is stored in `instance_config` and audited as `config-changed`
 * on `instance-config:session-lifetime`; a shorter one ends the older sessions at their
 * next request; out-of-bounds hours, a non-administrator and a lifetime the configuration
 * sets change nothing; the configuration's lifetime wins and is read-only.
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  SESSION_COOKIE,
  SESSION_LIFETIME_KEY,
  SESSION_LIFETIME_OBJECT_ID,
} from '../../../src/server/auth';
import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import {
  HOURS_FIELD,
  LIFETIME_PROBLEM_PARAM,
  SESSION_LIFETIME_ACTION,
} from '../../../src/server/instance';
import { ManualClock } from '../../../src/server/store/clock';
import { memoryStoreDeps } from '../../support/compose/testing';
import { validEnv } from '../../support/config/testing';

const PUBLIC_URL = 'https://gateway.example.com';
const OPERATOR_EMAIL = 'ops@example.com';
const HOUR_MS = 3_600_000;

type Caller = 'operator' | 'user';

describe('the lifetime of a web session', () => {
  let root: GatewayRoot | null = null;
  let clock: ManualClock;

  afterEach(async () => {
    await root?.close();
    root = null;
  });

  async function open(env: Record<string, string | undefined> = {}): Promise<GatewayRoot> {
    clock = new ManualClock('2026-12-02T09:00:00Z');
    root = await buildRoot({
      loadConfig: () =>
        loadInstanceConfig({
          env: validEnv({
            VAUBAAN_PUBLIC_URL: PUBLIC_URL,
            VAUBAAN_ADMIN_EMAILS: OPERATOR_EMAIL,
            ...env,
          }),
        }),
      logWrite: () => undefined,
      clock,
      ...memoryStoreDeps,
    });
    return root;
  }

  async function cookieOf(r: GatewayRoot, as: Caller): Promise<string> {
    const user = await r.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: `idp|${as}`,
      email: as === 'operator' ? OPERATOR_EMAIL : 'dev@example.com',
    });
    const session = await r.auth.sessions.create({
      kind: 'user',
      userId: user.id,
      login: { email: user.email, groups: [] },
    });
    return `${SESSION_COOKIE}=${session.id}`;
  }

  async function save(r: GatewayRoot, hours: string, as: Caller = 'operator'): Promise<Response> {
    return r.instance.handlers.setSessionLifetime(
      new Request(`${PUBLIC_URL}${SESSION_LIFETIME_ACTION}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: PUBLIC_URL,
          cookie: await cookieOf(r, as),
        },
        body: new URLSearchParams({ [HOURS_FIELD]: hours }).toString(),
      }),
    );
  }

  async function lifetimeAudit(r: GatewayRoot) {
    return (await r.store.audit.list({ kind: 'admin' })).filter(
      (e) => e.kind === 'admin' && e.object.id === SESSION_LIFETIME_OBJECT_ID,
    );
  }

  const signedIn = async (r: GatewayRoot, cookie: string) =>
    (await r.auth.sessions.read(new Headers({ cookie }))) !== null;

  it('lasts 24 hours by default, and an hour without use no longer ends it', async () => {
    const r = await open();
    expect(await r.auth.sessionLifetime.state()).toEqual({ hours: 24, source: 'default' });
    const cookie = await cookieOf(r, 'user');
    clock.advance(5 * HOUR_MS);
    expect(await signedIn(r, cookie)).toBe(true);
    clock.advance(18 * HOUR_MS);
    expect(await signedIn(r, cookie)).toBe(true);
    clock.advance(HOUR_MS);
    expect(await signedIn(r, cookie)).toBe(false);
  });

  it('stores the lifetime an administrator saves, audited once; a shorter one ends older sessions', async () => {
    const r = await open();
    const older = await cookieOf(r, 'user');
    clock.advance(3 * HOUR_MS);

    const saved = await save(r, ' 2 ');
    expect(saved.status).toBe(303);
    expect(saved.headers.get('location')).toBe('/admin#session-lifetime');
    expect(await r.store.config.get(SESSION_LIFETIME_KEY)).toBe('2');
    expect(await r.auth.sessionLifetime.state()).toEqual({ hours: 2, source: 'admin' });
    const entries = await lifetimeAudit(r);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      act: 'config-changed',
      object: { type: 'instance-config', id: SESSION_LIFETIME_OBJECT_ID },
      before: { hours: 24, source: 'default' },
      after: { hours: 2, source: 'admin' },
    });
    expect(await signedIn(r, older)).toBe(false);

    // The same hours again change nothing and write nothing; 24 clears the stored value.
    await save(r, '2');
    expect(await lifetimeAudit(r)).toHaveLength(1);
    await save(r, '24');
    expect(await r.store.config.get(SESSION_LIFETIME_KEY)).toBeNull();
    expect(await r.auth.sessionLifetime.state()).toEqual({ hours: 24, source: 'default' });
  });

  it.each(['0', '721', '1.5', 'a day', ''])('refuses %j, and stores nothing', async (hours) => {
    const r = await open();
    const response = await save(r, hours);
    expect(response.headers.get('location')).toBe(
      `/admin?${LIFETIME_PROBLEM_PARAM}=invalid#session-lifetime`,
    );
    expect(await r.store.config.get(SESSION_LIFETIME_KEY)).toBeNull();
    expect(await lifetimeAudit(r)).toHaveLength(0);
  });

  it('refuses a signed-in user who is not an administrator', async () => {
    const r = await open();
    expect((await save(r, '48', 'user')).status).toBe(403);
    expect(await r.store.config.get(SESSION_LIFETIME_KEY)).toBeNull();
  });

  it('a lifetime set by the configuration wins over a stored one and cannot be changed', async () => {
    const r = await open({ VAUBAAN_SESSION_LIFETIME_HOURS: '8' });
    await r.store.config.set(SESSION_LIFETIME_KEY, '72');
    expect(r.auth.sessionLifetime.isLocked()).toBe(true);
    expect(await r.auth.sessionLifetime.state()).toEqual({ hours: 8, source: 'config' });
    const response = await save(r, '48');
    expect(response.headers.get('location')).toBe(
      `/admin?${LIFETIME_PROBLEM_PARAM}=locked#session-lifetime`,
    );
    expect(await r.store.config.get(SESSION_LIFETIME_KEY)).toBe('72');
    expect(await lifetimeAudit(r)).toHaveLength(0);
  });

  it('refuses a configured lifetime out of bounds at load', () => {
    expect(() =>
      loadInstanceConfig({ env: validEnv({ VAUBAAN_SESSION_LIFETIME_HOURS: '721' }) }),
    ).toThrow(/sessions\.lifetime_hours: expected an integer from 1 to 720/);
  });
});
