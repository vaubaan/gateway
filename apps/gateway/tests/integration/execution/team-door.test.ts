/**
 * The execution door with several keys on one mission, over HTTP (spec §0
 * "Mission token", §3.2 "one budget per mission, however many agents or
 * tokens", §7.9 bis, §8 "the token used and its holder"; ADR
 * a-mission-is-reached-through-its-accounts-and-a-token-is-a-name).
 *
 *   - three keys draw from ONE counter and are attributed separately, by their name,
 *     in the audit, the mission log and the catalog;
 *   - the holder is the token's name, whatever the caller declares;
 *   - a key made by a user who then loses the mission, or is deactivated, keeps working:
 *     a key is a name, not a person;
 *   - a key rotated or revoked on its own is refused 401 with the reason at the very next
 *     call while the others keep working;
 *   - the mission's own state still rules every key: revoked is `mission-inactive` for all
 *     of them; a deactivated creator stops none of them.
 */
import { AUTH_FAILURE_MESSAGES, AUTH_REQUIRED_RPC_CODE } from '@vaubaan/gateway-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { MissionCatalog } from '../../../src/server/execution';
import {
  executionInstance,
  line,
  TEST_PUBLIC_URL,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import type { UserRecord } from '../../../src/server/store/types';
import { letReach, stopReach } from '../../support/missions/reach';

const READ = 'depot.read';
const TOOL = 'depot__read_item';
const ARGS = { space: 'scratch', item: 'readme' };
const QUOTA = 5;

describe('execution door: one mission, several token holders', () => {
  let instance: ExecutionInstance;
  let ada: UserRecord;
  let bob: UserRecord;
  let mission: IssuedMission;
  /** Bearers: the mission's first key (Ada's), the one Bob made, the CI runner's. */
  let adaToken: string;
  let bobToken: string;
  let ciToken: string;

  beforeEach(async () => {
    instance = await executionInstance();
    ({ ada } = instance);
    bob = await instance.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|bob',
      email: 'bob@example.com',
    });
    mission = await instance.issue({
      policy: [line(READ, QUOTA)],
      spaces: ['scratch'],
      name: 'Team mission',
    });
    adaToken = mission.token;
    await letReach(instance.root.store, mission.mission.id, bob.id);
    bobToken = await generate(bob);
    const named = await instance.root.missions.tokens.createToken(
      ada,
      mission.mission.id,
      'CI runner',
    );
    if (!named.ok) throw new Error(`named token refused: ${named.reason}`);
    ciToken = named.token.secret;
  });
  afterEach(async () => {
    await instance.close();
  });

  const ADA_KEY = 'key of ada@example.com';
  const BOB_KEY = 'Bob laptop';

  /** Bob's key: made the first time, replaced (same name) after. */
  async function generate(user: UserRecord): Promise<string> {
    const { tokens } = instance.root.missions;
    const current = (await instance.root.store.missions.listTokens(mission.mission.id)).find(
      (t) => t.status === 'active' && t.name === BOB_KEY,
    );
    const generated = current
      ? await tokens.replaceToken(user, mission.mission.id, current.id)
      : await tokens.createToken(user, mission.mission.id, BOB_KEY);
    if (!generated.ok) throw new Error(`generate refused: ${generated.reason}`);
    return generated.token.secret;
  }

  let nextId = 1;
  function call(token: string, headers: Record<string, string> = {}, meta?: object) {
    return instance.rpc(
      token,
      {
        jsonrpc: '2.0',
        id: nextId++,
        method: 'tools/call',
        params: { name: TOOL, arguments: ARGS, ...(meta ? { _meta: meta } : {}) },
      },
      headers,
    );
  }

  const allowed = (body: RpcBody) => body.error === undefined && body.result !== undefined;

  /** The token authenticates and its mission serves: `tools/list` answers (no credit is spent). */
  async function serves(token: string): Promise<boolean> {
    const answer = await instance.rpc(token, {
      jsonrpc: '2.0',
      id: nextId++,
      method: 'tools/list',
    });
    return answer.status === 200 && allowed(answer.body);
  }

  async function catalog(token: string): Promise<{ status: number; body: MissionCatalog }> {
    const response = await instance.root.execution.handlers.catalog(
      new Request(`${TEST_PUBLIC_URL}/mcp/catalog`, {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    return { status: response.status, body: (await response.json()) as MissionCatalog };
  }

  const callEntries = async () =>
    (await instance.root.store.audit.list({ missionId: mission.mission.id, kind: 'call' })).flatMap(
      (e) => (e.kind === 'call' ? [e] : []),
    );

  const consumed = async (): Promise<number> => {
    const missionLog = await instance.root.store.missionLogs.getByMission(mission.mission.id);
    if (!missionLog) return 0;
    const counters = await instance.root.store.missionLogs.counters(missionLog.id);
    return counters.filter((c) => c.riskId === READ).reduce((sum, c) => sum + c.consumed, 0);
  };

  /** The 401 of a token that authenticated before and no longer does. */
  function expectStopped(
    answer: { status: number; headers: Headers; body: RpcBody },
    reason: keyof typeof AUTH_FAILURE_MESSAGES,
  ): void {
    expect(answer.status).toBe(401);
    expect(answer.headers.get('www-authenticate')).toContain('Bearer');
    expect(answer.body.error).toEqual({
      code: AUTH_REQUIRED_RPC_CODE,
      message: AUTH_FAILURE_MESSAGES[reason],
      data: { reason },
    });
  }

  // ── One budget, attributed per holder ─────────────────────────────────────

  it('three keys share one counter and are attributed separately, by name', async () => {
    for (const token of [adaToken, bobToken, ciToken, bobToken, adaToken]) {
      expect(allowed((await call(token)).body)).toBe(true);
    }
    // Five calls by three holders spent the five credits of the ONE budget...
    expect(await consumed()).toBe(QUOTA);
    // ...so the sixth is refused whoever makes it: a token does not come with a budget.
    for (const token of [ciToken, bobToken, adaToken]) {
      const refused = await call(token);
      expect(refused.status).toBe(200);
      expect(refused.body.error?.data).toMatchObject({
        code: 'budget-exhausted',
        risk_id: READ,
        quota: QUOTA,
        consumed: QUOTA,
      });
    }
    expect(await consumed()).toBe(QUOTA);

    // The audit names the token used and its holder on every entry, refused ones included.
    const entries = await callEntries();
    expect(entries.map((e) => [e.token_holder, e.decision])).toEqual([
      [ADA_KEY, 'allowed'],
      [BOB_KEY, 'allowed'],
      ['CI runner', 'allowed'],
      [BOB_KEY, 'allowed'],
      [ADA_KEY, 'allowed'],
      ['CI runner', 'refused'],
      [BOB_KEY, 'refused'],
      [ADA_KEY, 'refused'],
    ]);
    const tokens = await instance.root.store.missions.listTokens(mission.mission.id);
    const idOf = (name: string) => tokens.find((t) => t.name === name)?.id;
    expect(entries.map((e) => e.token_id)).toEqual(
      [ADA_KEY, BOB_KEY, 'CI runner', BOB_KEY, ADA_KEY, 'CI runner', BOB_KEY, ADA_KEY].map(idOf),
    );

    // The mission log: the same attribution on the events, and the per-holder table.
    const view = await instance.root.audit.missionLogs.get(ada, mission.mission.id);
    expect(view?.holder_activity.map((a) => [a.holder?.label, a.allowed, a.refused])).toEqual([
      [BOB_KEY, 2, 1],
      [ADA_KEY, 2, 1],
      ['CI runner', 1, 1],
    ]);
    const calls = view?.events.filter((e) => e.kind.startsWith('call-')) ?? [];
    expect(calls.map((e) => e.holder?.label).reverse()).toEqual([
      ADA_KEY,
      BOB_KEY,
      'CI runner',
      BOB_KEY,
      ADA_KEY,
      'CI runner',
      BOB_KEY,
      ADA_KEY,
    ]);
    // The per-holder counts are not a budget: the budget line is the mission's.
    expect(view?.risks.find((r) => r.risk_id === READ)).toMatchObject({
      quota: QUOTA,
      consumed: QUOTA,
      remaining: 0,
      exhausted: true,
    });

    // The Record of one key, by the name the mission's page links with.
    const viewer = { kind: 'user', user: ada, groups: [], isOperator: false } as const;
    const NONE = {
      missionId: null,
      user: null,
      accountId: null,
      tool: null,
      decision: null,
      agentLabel: null,
      tokenHolder: null,
      unlabelled: false,
      kind: null,
      since: null,
      until: null,
    } as const;
    const bobs = await instance.root.audit.query.search(viewer, {
      ...NONE,
      missionId: mission.mission.id,
      tokenHolder: BOB_KEY,
    });
    expect(
      bobs.entries.map((e) => (e.kind === 'call' ? [e.decision, e.token?.label] : [])),
    ).toEqual([
      ['refused', BOB_KEY],
      ['allowed', BOB_KEY],
      ['allowed', BOB_KEY],
    ]);
    const searched = async (tokenHolder: string) =>
      (await instance.root.audit.query.search(viewer, { ...NONE, tokenHolder })).entries.flatMap(
        (e) => (e.kind === 'call' ? [e.token] : []),
      );
    // An email names its personal key.
    expect(await searched(ada.email)).toEqual(
      Array.from({ length: 3 }, () => ({ key: ADA_KEY, label: ADA_KEY })),
    );
    expect(await searched('CI runner')).toEqual(
      Array.from({ length: 2 }, () => ({ key: 'CI runner', label: 'CI runner' })),
    );
    expect(await searched('nobody@example.com')).toEqual([]);
    expect(await searched('No such runner')).toEqual([]);
  });

  it('the holder is the token’s name: nothing a caller sends changes who called', async () => {
    // Bob's token, declaring to be Ada in every way a caller can.
    const answer = await call(
      bobToken,
      { 'x-vaubaan-agent': ada.email, 'x-vaubaan-holder': ada.id, 'x-vaubaan-token': 'CI runner' },
      { agent: ada.email, holder: ADA_KEY, token_holder: ADA_KEY, token_kind: 'named' },
    );
    expect(allowed(answer.body)).toBe(true);
    const [entry] = await callEntries();
    expect(entry).toMatchObject({
      token_holder: BOB_KEY,
      // What was declared is kept as what it is: a label.
      agent_label: ada.email,
    });
    const missionLog = await instance.root.store.missionLogs.getByMission(mission.mission.id);
    const [event] = await instance.root.store.missionLogs.listEvents(missionLog?.id ?? '');
    expect(event?.details).toMatchObject({
      holder: BOB_KEY,
      agent_label: ada.email,
    });
  });

  it('the catalog says which key is calling, and who created the mission', async () => {
    const asAda = await catalog(adaToken);
    const asBob = await catalog(bobToken);
    const asCi = await catalog(ciToken);
    expect(asAda.body.token).toMatchObject({ holder: ADA_KEY });
    expect(asBob.body.token).toMatchObject({ holder: BOB_KEY });
    expect(asCi.body.token).toMatchObject({ holder: 'CI runner' });
    for (const answer of [asAda, asBob, asCi]) {
      expect(answer.status).toBe(200);
      expect(answer.body.mission).toMatchObject({ name: 'Team mission', creator: ada.email });
      // The prefix is the public part; no secret is in a catalog.
      expect(answer.body.token.prefix).toMatch(/^[A-Za-z0-9]{8}$/);
    }
    const text = JSON.stringify([asAda.body, asBob.body, asCi.body]);
    for (const bearer of [adaToken, bobToken, ciToken]) {
      expect(text).not.toContain(bearer.slice(-32));
    }
    // Same budget lines for every holder: one budget.
    expect(asBob.body.budget).toEqual(asAda.body.budget);
    expect(asCi.body.budget).toEqual(asAda.body.budget);
  });

  it('records when each token was last used, and nothing for a token never presented', async () => {
    await call(bobToken);
    const tokens = await instance.root.store.missions.listTokens(mission.mission.id);
    const lastUsed = (name: string) => tokens.find((t) => t.name === name)?.lastUsedAt;
    expect(lastUsed(BOB_KEY)).toEqual(expect.any(String));
    expect(lastUsed(ADA_KEY)).toBeNull();
    expect(lastUsed('CI runner')).toBeNull();
    const view = await instance.root.missions.tokens.tokens(ada, mission.mission.id);
    expect(view?.tokens.map((t) => [t.name, t.last_used_at !== null])).toEqual([
      [ADA_KEY, false],
      [BOB_KEY, true],
      ['CI runner', false],
    ]);
  });

  // ── A key is a name, not a person ─────────────────────────────────────────

  it('a key made by a user who no longer reaches the mission keeps working', async () => {
    expect(allowed((await call(bobToken)).body)).toBe(true);
    await stopReach(instance.root.store, mission.mission.id, bob.id);
    expect(allowed((await call(bobToken)).body)).toBe(true);
    expect(allowed((await call(adaToken)).body)).toBe(true);
  });

  it('a key made by a user who is deactivated keeps working; nothing is revoked', async () => {
    expect(allowed((await call(bobToken)).body)).toBe(true);
    const operator = { actorId: ada.id, userId: ada.id };
    await instance.root.users.service.deactivate(operator, bob.id);
    expect(allowed((await call(bobToken)).body)).toBe(true);
    const acts = (await instance.root.store.audit.list({ kind: 'admin' })).flatMap((e) =>
      e.kind === 'admin' && e.act === 'mission-token-revoked' ? [e] : [],
    );
    expect(acts).toEqual([]);
  });

  // ── A key that stops working ──────────────────────────────────────────────

  it('tells a rotated token from a revoked one, each on its own', async () => {
    for (const token of [bobToken, ciToken]) expect(allowed((await call(token)).body)).toBe(true);
    const { tokens } = instance.root.missions;

    const fresh = await generate(bob);
    expectStopped(await call(bobToken), 'token-rotated');
    expect(allowed((await call(fresh)).body)).toBe(true);

    const view = await tokens.tokens(ada, mission.mission.id);
    const ci = view?.tokens.find((t) => t.name === 'CI runner');
    await tokens.revokeToken(ada, mission.mission.id, ci?.id ?? '');
    expectStopped(await call(ciToken), 'token-revoked');
    // Neither says anything about the mission: its other holders are served.
    expect(allowed((await call(adaToken)).body)).toBe(true);
    expect(allowed((await call(fresh)).body)).toBe(true);
  });

  // ── The mission still rules every holder ──────────────────────────────────

  it('a revoked mission is `mission-inactive` for its keys', async () => {
    await instance.root.missions.service.revoke(ada, mission.mission.id);
    for (const token of [adaToken, bobToken, ciToken]) {
      const answer = await instance.rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(answer.body.error?.data).toMatchObject({
        code: 'mission-inactive',
        status: 'revoked',
      });
    }
  });

  it('a deactivated creator stops no key: every token serves before, during and after', async () => {
    for (const token of [adaToken, bobToken, ciToken]) {
      expect(allowed((await call(token)).body)).toBe(true);
    }
    const carol = await instance.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|carol',
      email: 'carol@example.com',
    });
    const operator = { actorId: carol.id, userId: carol.id };
    await instance.root.users.service.deactivate(operator, ada.id);
    for (const token of [adaToken, bobToken, ciToken]) {
      expect(await serves(token), token.slice(0, 17)).toBe(true);
    }
    await instance.root.users.service.reactivate(operator, ada.id);
    for (const token of [adaToken, bobToken, ciToken]) {
      expect(await serves(token), token.slice(0, 17)).toBe(true);
    }
  });
});
