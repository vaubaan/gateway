/**
 * A key's own expiry (spec authority: "one token per holder (each may expire)"; intent
 * decide-once-what-an-agent-may-risk-on-my-account, "Write a mission as a role…"):
 *
 *   - a key is given an expiry when it is made or replaced, whoever makes it; none by
 *     default, and a key without one is never refused for it;
 *   - an expired key is refused at the MCP door (401 `token-expired`, the sentence names
 *     when), from the instant of its `expires_at` on, and nothing reaches the service;
 *   - the other keys and the mission are untouched; replacing the key gives a new one with
 *     its own expiry, the old one stays refused;
 *   - an expiry already past is refused with a sentence, by the service and over HTTP.
 *
 * The door reads the system clock: `vi.setSystemTime` moves it (only `Date` is faked).
 */
import { AUTH_REQUIRED_RPC_CODE } from '@vaubaan/gateway-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { letReach } from '../../support/missions/reach';

import {
  executionInstance,
  line,
  TEST_PUBLIC_URL,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { sessionHeaders } from '../missions/support';
import type { UserRecord } from '../../../src/server/store/types';

const READ = 'depot.read';
const TOOL = 'depot__read_item';
const ARGS = { space: 'scratch', item: 'readme' };
const T0 = new Date('2026-12-14T10:00:00.000Z');
const HOUR_MS = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

describe("a key's own expiry at the MCP door", () => {
  let instance: ExecutionInstance;
  let ada: UserRecord;
  let bob: UserRecord;
  let mission: IssuedMission;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    instance = await executionInstance();
    ({ ada } = instance);
    bob = await instance.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|bob',
      email: 'bob@example.com',
    });
    mission = await instance.issue({ policy: [line(READ, 100)], spaces: ['scratch'] });
    await letReach(instance.root.store, mission.mission.id, bob.id);
  });
  afterEach(async () => {
    await instance.close();
    vi.useRealTimers();
  });

  const tokens = () => instance.root.missions.tokens;

  /** The user's own key, `<email> laptop`: made the first time, replaced after. */
  async function generate(user: UserRecord, expiresAt?: string | null) {
    const name = `${user.email.split('@')[0]} laptop`;
    const choices = expiresAt === undefined ? {} : { expiresAt };
    const current = (await instance.root.store.missions.listTokens(mission.mission.id)).find(
      (t) => t.status === 'active' && t.name === name,
    );
    const made = current
      ? await tokens().replaceToken(user, mission.mission.id, current.id, choices)
      : await tokens().createToken(user, mission.mission.id, name, choices);
    if (!made.ok) throw new Error(`generate refused: ${made.reason}`);
    return made.token;
  }

  async function named(name: string, expiresAt?: string | null) {
    const made = await tokens().createToken(
      ada,
      mission.mission.id,
      name,
      expiresAt === undefined ? {} : { expiresAt },
    );
    if (!made.ok) throw new Error(`named refused: ${made.reason}`);
    return made.token;
  }

  const stored = async (prefix: string) =>
    (await instance.root.store.missions.listTokens(mission.mission.id)).find(
      (t) => t.prefix === prefix,
    );

  let nextId = 1;
  const call = (token: string) =>
    instance.rpc(token, {
      jsonrpc: '2.0',
      id: nextId++,
      method: 'tools/call',
      params: { name: TOOL, arguments: ARGS },
    });

  const served = (answer: { status: number; body: RpcBody }) =>
    answer.status === 200 && answer.body.error === undefined && answer.body.result !== undefined;

  function expectExpired(answer: { status: number; body: RpcBody }, expiredAt: string): void {
    expect(answer.status).toBe(401);
    expect(answer.body.error).toMatchObject({
      code: AUTH_REQUIRED_RPC_CODE,
      data: { reason: 'token-expired' },
    });
    expect(answer.body.error?.message).toContain(`expired at ${expiredAt}`);
  }

  it('a key is given an expiry when made or replaced, whoever makes it; none by default', async () => {
    const later = iso(T0.getTime() + HOUR_MS);
    const bobs = await generate(bob, later);
    expect((await stored(bobs.prefix))?.expiresAt).toBe(later);
    const ci = await named('CI runner', later);
    expect((await stored(ci.prefix))?.expiresAt).toBe(later);
    // None by default: the mission's first key, a key generated without a choice.
    expect((await stored(mission.prefix))?.expiresAt).toBeNull();
    const plain = await named('Plain');
    expect((await stored(plain.prefix))?.expiresAt).toBeNull();

    // Replaced: the new key has the expiry chosen now, never the old one's.
    const ciRow = await stored(ci.prefix);
    const replaced = await tokens().replaceToken(ada, mission.mission.id, ciRow?.id ?? '', {
      expiresAt: null,
    });
    if (!replaced.ok) throw new Error(`replace refused: ${replaced.reason}`);
    expect((await stored(replaced.token.prefix))?.expiresAt).toBeNull();
    const bobsAgain = await generate(bob, iso(T0.getTime() + 2 * HOUR_MS));
    expect((await stored(bobsAgain.prefix))?.expiresAt).toBe(iso(T0.getTime() + 2 * HOUR_MS));
  });

  it('an expired key is refused 401 with when it expired, and nothing reaches the service', async () => {
    const at = iso(T0.getTime() + HOUR_MS);
    const bobs = await generate(bob, at);
    expect(served(await call(bobs.secret))).toBe(true);
    const upstream = instance.depot.calls.length;
    const entries = (await instance.root.store.audit.list({ kind: 'call' })).length;

    vi.setSystemTime(T0.getTime() + 2 * HOUR_MS);
    expectExpired(await call(bobs.secret), at);
    expect(instance.depot.calls.length).toBe(upstream);
    // Before the pipeline: no call entry either.
    expect((await instance.root.store.audit.list({ kind: 'call' })).length).toBe(entries);
  });

  it('the boundary: a key whose expiry is now is refused; one a millisecond later is accepted', async () => {
    const now = T0.getTime() + HOUR_MS;
    const atNow = await generate(bob, iso(now));
    const justAfter = await named('CI runner', iso(now + 1));
    vi.setSystemTime(now);
    expectExpired(await call(atNow.secret), iso(now));
    expect(served(await call(justAfter.secret))).toBe(true);
  });

  it("one key's expiry leaves the other keys and the mission as they were", async () => {
    const at = iso(T0.getTime() + HOUR_MS);
    const bobs = await generate(bob, at);
    const ci = await named('CI runner');
    vi.setSystemTime(T0.getTime() + 2 * HOUR_MS);
    expectExpired(await call(bobs.secret), at);
    expect(served(await call(mission.token))).toBe(true);
    expect(served(await call(ci.secret))).toBe(true);
    const record = await instance.root.store.missions.getById(mission.mission.id);
    expect(record?.status).toBe('active');
    expect(record?.expiresAt).toBeNull();
    // The expired key's row stays as it was: nothing was written by the refusal.
    expect((await stored(bobs.prefix))?.status).toBe('active');
  });

  it('replacing an expired key gives a new key with its own expiry; the old one stays refused', async () => {
    const at = iso(T0.getTime() + HOUR_MS);
    const bobs = await generate(bob, at);
    const ci = await named('CI runner', at);
    vi.setSystemTime(T0.getTime() + 2 * HOUR_MS);
    expectExpired(await call(bobs.secret), at);

    const next = iso(T0.getTime() + 24 * HOUR_MS);
    const bobsNew = await generate(bob, next);
    expect((await stored(bobsNew.prefix))?.expiresAt).toBe(next);
    expect(served(await call(bobsNew.secret))).toBe(true);
    expect((await call(bobs.secret)).status).toBe(401);

    const ciRow = await stored(ci.prefix);
    const ciNew = await tokens().replaceToken(ada, mission.mission.id, ciRow?.id ?? '', {
      expiresAt: next,
    });
    if (!ciNew.ok) throw new Error(`replace refused: ${ciNew.reason}`);
    expect(served(await call(ciNew.token.secret))).toBe(true);
    expect((await call(ci.secret)).status).toBe(401);
    expect((await instance.root.store.missions.getById(mission.mission.id))?.status).toBe('active');
  });

  it('a key without an expiry (every key made before) is accepted at any time', async () => {
    const ci = await named('CI runner');
    expect((await stored(ci.prefix))?.expiresAt).toBeNull();
    expect((await stored(mission.prefix))?.expiresAt).toBeNull();
    vi.setSystemTime(new Date('2046-06-01T00:00:00.000Z'));
    expect(served(await call(mission.token))).toBe(true);
    expect(served(await call(ci.secret))).toBe(true);
  });

  it('an expiry already past, or not a date, is refused with a sentence and no key is made', async () => {
    const before = (await instance.root.store.missions.listTokens(mission.mission.id)).length;
    for (const bad of [iso(T0.getTime()), iso(T0.getTime() - 1), 'tomorrow', 42]) {
      const refused = await tokens().createToken(bob, mission.mission.id, 'bob laptop', {
        expiresAt: bad,
      });
      if (refused.ok || refused.reason !== 'invalid-expiry')
        throw new Error('expected invalid-expiry');
      expect(refused.problem).toMatch(/^The key's expiry is (in the past|not a valid date)/);
      expect(
        await tokens().createToken(ada, mission.mission.id, 'CI runner', { expiresAt: bad }),
      ).toMatchObject({ ok: false, reason: 'invalid-expiry' });
    }
    expect((await instance.root.store.missions.listTokens(mission.mission.id)).length).toBe(before);
  });
});

describe('a key expiry over HTTP', () => {
  let instance: ExecutionInstance;

  beforeEach(async () => {
    instance = await executionInstance();
  });
  afterEach(async () => {
    await instance.close();
  });

  it('the key routes take `expires_at`, refuse one in the past with 422 and a sentence, and the tokens view lists it', async () => {
    const { ada } = instance;
    const mission = await instance.issue({ policy: [line(READ, 100)], spaces: ['scratch'] });
    const { handlers } = instance.root.missions;
    const asAda = await sessionHeaders(instance.root, ada);
    const post = (path: string, body?: unknown) =>
      new Request(`${TEST_PUBLIC_URL}/api/missions/${mission.mission.id}${path}`, {
        method: 'POST',
        headers: asAda,
        body: body === undefined ? undefined : JSON.stringify(body),
      });

    const past = new Date(Date.now() - 60_000).toISOString();
    const refused = await handlers.createToken(
      post('/tokens', { name: 'CI runner', expires_at: past }),
      mission.mission.id,
    );
    expect(refused.status).toBe(422);
    const answer = (await refused.json()) as { error: string; message: string };
    expect(answer.error).toBe('invalid-expiry');
    expect(answer.message).toMatch(/in the past/);

    const later = new Date(Date.now() + 86_400_000).toISOString();
    const created = await handlers.createToken(
      post('/tokens', { name: 'CI runner', expires_at: later }),
      mission.mission.id,
    );
    expect(created.status).toBe(201);
    // No expiry: a key that never expires, as before.
    expect(
      (await handlers.createToken(post('/tokens', { name: 'Plain' }), mission.mission.id)).status,
    ).toBe(201);
    // Anything else in the body is a 400.
    expect(
      (
        await handlers.createToken(
          post('/tokens', { name: 'X', expiry: later }),
          mission.mission.id,
        )
      ).status,
    ).toBe(400);

    const view = await instance.root.missions.tokens.tokens(ada, mission.mission.id);
    const byName = Object.fromEntries((view?.tokens ?? []).map((t) => [t.name, t.expires_at]));
    expect(byName).toEqual({ 'CI runner': later, Plain: null, [`key of ${ada.email}`]: null });
  });
});
