/**
 * The named tokens of a mission over the real root (spec §0 "Mission token"; §7.9 bis;
 * ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name).
 *
 * What is proven here, each on the service and on the HTTP handlers where the rule is the
 * handler's:
 *
 *   - a token is a name: whoever reaches the mission (an active user of every account it
 *     holds) makes one under a new name, replaces one (same name) and revokes one; who
 *     made it is information;
 *   - a user who does not reach the mission is told it does not exist;
 *   - a token's secret is in the answer that made it, once: no answer of any API and no
 *     row of the store carries it afterwards (the store keeps a hash);
 *   - every one of these acts leaves its administrative entry and its mission log event.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { GatewayRoot } from '../../../src/server/compose/root';
import type {
  BootstrapKit,
  MissionDraft,
  MissionTokens,
  MissionTokenService,
} from '../../../src/server/missions';
import type { MissionRecord, UserRecord } from '../../../src/server/store/types';
import { letReach, stopReach } from '../../support/missions/reach';
import {
  buildTestRoot,
  PUBLIC_URL,
  seedInstance,
  sessionHeaders,
  type SeededInstance,
} from './support';
import { labelled } from './labelled';

const SECRET_SHAPE = /^vbn_live_[A-Za-z0-9]{8}_[A-Za-z0-9]{32}$/;

describe('missions: named tokens', () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;
  let tokens: MissionTokenService;
  let ada: UserRecord;
  let bob: UserRecord;
  let carol: UserRecord;
  let mission: MissionRecord;
  /** The secret of the token the mission was born with, `key of <Ada's email>`. */
  let adaSecret: string;

  beforeEach(async () => {
    root = await buildTestRoot();
    seeded = await seedInstance(root);
    ({ ada, bob } = seeded);
    carol = await root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|carol',
      email: 'carol@example.com',
    });
    tokens = root.missions.tokens;
    const issued = await root.missions.service.issue(ada, draft());
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    mission = issued.mission;
    adaSecret = issued.token.secret;
  });
  afterEach(async () => {
    await root.close();
  });

  function draft(overrides: Partial<MissionDraft> = {}): MissionDraft {
    return {
      name: 'Ship the billing page',
      accounts: [
        labelled(root, seeded.github.account, {
          trustLevels: {
            'github.read-code': 'trusting',
            'github.branch-write': 'trusting',
            'github.git-push': 'trusting',
            'github.bulk-file-write': 'trusting',
            'github.create-pr': 'trusting',
            'github.branch-delete': 'trusting',
            'github.force-push': 'trusting',
          },
        }),
      ],
      ...overrides,
    };
  }

  const bobReaches = () => letReach(root.store, mission.id, bob.id);

  async function bobToken(): Promise<{ secret: string; prefix: string; kit: BootstrapKit }> {
    const made = await tokens.createToken(bob, mission.id, 'Bob laptop');
    if (!made.ok) throw new Error(`create refused: ${made.reason}`);
    return { ...made.token, kit: made.kit };
  }

  const tokensOf = async (user: UserRecord): Promise<MissionTokens> => {
    const view = await tokens.tokens(user, mission.id);
    if (!view) throw new Error('expected the tokens');
    return view;
  };

  const idOf = async (name: string): Promise<string> =>
    (await tokensOf(ada)).tokens.find((t) => t.name === name)?.id ?? '';

  const adminActs = async (): Promise<string[]> =>
    (await root.store.audit.list({ kind: 'admin' })).flatMap((e) =>
      e.kind === 'admin' && e.object.id === mission.id ? [e.act] : [],
    );

  describe('who reaches the mission', () => {
    it('a mission is born with one key, named after its creator; a user who reaches it reads its keys, nobody else', async () => {
      expect((await tokensOf(ada)).tokens.map((t) => [t.name, t.created_by])).toEqual([
        [`key of ${ada.email}`, ada.email],
      ]);
      expect(await tokens.tokens(bob, mission.id)).toBeNull();
      await bobReaches();
      expect((await tokensOf(bob)).tokens.map((t) => t.name)).toEqual([`key of ${ada.email}`]);
      // No longer a user of its account: the mission is gone for him again.
      await stopReach(root.store, mission.id, bob.id);
      expect(await tokens.tokens(bob, mission.id)).toBeNull();
      expect(await tokens.createToken(bob, mission.id, 'Bob laptop')).toEqual({
        ok: false,
        reason: 'not-found',
      });
    });

    it('whoever reaches it makes, replaces and revokes any key, the creator’s included', async () => {
      await bobReaches();
      const bobs = await bobToken();
      expect(bobs.secret).toMatch(SECRET_SHAPE);
      expect(bobs.kit.env).toContain(bobs.secret);
      expect(await root.missions.service.verifyToken(bobs.secret)).toMatchObject({
        outcome: 'verified',
        token: { name: 'Bob laptop' },
      });
      // Bob replaces Ada's key: same name, a new secret.
      const replaced = await tokens.replaceToken(
        bob,
        mission.id,
        await idOf(`key of ${ada.email}`),
      );
      if (!replaced.ok) throw new Error(`replace refused: ${replaced.reason}`);
      expect(await root.missions.service.verifyToken(adaSecret)).toMatchObject({
        outcome: 'retired',
        reason: 'rotated',
      });
      expect(await root.missions.service.verifyToken(replaced.token.secret)).toMatchObject({
        outcome: 'verified',
        token: { name: `key of ${ada.email}` },
      });
      // Ada revokes Bob's key.
      expect(await tokens.revokeToken(ada, mission.id, await idOf('Bob laptop'))).toMatchObject({
        ok: true,
        already: false,
      });
      expect(await root.missions.service.verifyToken(bobs.secret)).toMatchObject({
        outcome: 'retired',
        reason: 'revoked',
      });
      expect((await tokensOf(ada)).tokens.map((t) => [t.name, t.created_by])).toEqual([
        [`key of ${ada.email}`, bob.email],
      ]);
    });

    it('a key outlives the reach of the user who made it', async () => {
      await bobReaches();
      const bobs = await bobToken();
      await stopReach(root.store, mission.id, bob.id);
      expect((await root.missions.service.verifyToken(bobs.secret)).outcome).toBe('verified');
      await root.store.users.markRemoved(bob.id);
      expect((await root.missions.service.verifyToken(bobs.secret)).outcome).toBe('verified');
    });
  });

  describe('names', () => {
    it('a name identifies one working key; a typed name is checked', async () => {
      const created = await tokens.createToken(ada, mission.id, '  CI   runner ');
      if (!created.ok) throw new Error('named token refused');
      expect(created.token.secret).toMatch(SECRET_SHAPE);
      expect(created.kit.env).toContain(created.token.secret);
      expect(await root.missions.service.verifyToken(created.token.secret)).toMatchObject({
        outcome: 'verified',
        token: { name: 'CI runner' },
      });
      expect(await tokens.createToken(ada, mission.id, 'CI runner')).toEqual({
        ok: false,
        reason: 'name-taken',
      });
      for (const bad of ['', '   ', 'ci@acme.example', '-leading', 'x'.repeat(61), 7, null]) {
        expect(await tokens.createToken(ada, mission.id, bad), String(bad)).toMatchObject({
          ok: false,
          reason: 'invalid-name',
        });
      }
      expect((await tokensOf(ada)).tokens.map((t) => [t.name, t.created_by])).toEqual([
        [`key of ${ada.email}`, ada.email],
        ['CI runner', ada.email],
      ]);
      expect(await adminActs()).toEqual(['mission-issued', 'mission-token-issued']);

      // Revoked: the name is free again.
      expect(await tokens.revokeToken(ada, mission.id, await idOf('CI runner'))).toMatchObject({
        ok: true,
        already: false,
      });
      expect(await tokens.createToken(ada, mission.id, 'CI runner')).toMatchObject({ ok: true });
    });

    it('replacing a key retires it and issues a new one of the same name in one act', async () => {
      const ci = await tokens.createToken(ada, mission.id, 'CI runner');
      if (!ci.ok) throw new Error('expected a key');
      const id = await idOf('CI runner');
      const replaced = await tokens.replaceToken(ada, mission.id, id);
      if (!replaced.ok) throw new Error(`replace refused: ${replaced.reason}`);
      expect(replaced.rotated).toBe(true);
      expect(await root.missions.service.verifyToken(ci.token.secret)).toMatchObject({
        outcome: 'retired',
        reason: 'rotated',
      });
      // One working key of that name, never zero, never two.
      const named = (await root.store.missions.listTokens(mission.id)).filter(
        (t) => t.name === 'CI runner' && t.status === 'active',
      );
      expect(named.map((t) => t.prefix)).toEqual([replaced.token.prefix]);
      const rotated = (await root.store.audit.list({ kind: 'admin' })).flatMap((e) =>
        e.kind === 'admin' && e.act === 'mission-rotated' ? [e] : [],
      );
      expect(rotated).toMatchObject([
        {
          user_id: ada.id,
          after: { token_prefix: replaced.token.prefix, holder: 'CI runner' },
        },
      ]);
      // The old one is no longer replaceable: a second tab finds it replaced already.
      expect(await tokens.replaceToken(ada, mission.id, id)).toEqual({
        ok: false,
        reason: 'not-replaceable',
      });
      expect(await tokens.replaceToken(ada, mission.id, 'none')).toEqual({
        ok: false,
        reason: 'not-found',
      });
    });

    it('revoking the mission revokes every key; none is made after', async () => {
      await bobReaches();
      const bobs = await bobToken();
      const ci = await tokens.createToken(ada, mission.id, 'CI runner');
      if (!ci.ok) throw new Error('named token refused');
      const revoked = await root.missions.service.revoke(ada, mission.id);
      expect(revoked).toMatchObject({ ok: true, tokensRevoked: 3 });
      expect((await tokensOf(ada)).tokens).toEqual([]);
      expect((await tokensOf(ada)).issuable).toBe(false);
      for (const secret of [adaSecret, ci.token.secret, bobs.secret]) {
        expect(await root.missions.service.verifyToken(secret)).toMatchObject({
          outcome: 'retired',
          reason: 'revoked',
        });
      }
      expect(await tokens.createToken(ada, mission.id, 'CI runner')).toEqual({
        ok: false,
        reason: 'inactive',
        state: 'revoked',
      });
    });

    it('leaves a mission log event for each key made or revoked, once the mission log exists', async () => {
      const missionLog = await root.store.missionLogs.getOrCreate(mission.id);
      await bobReaches();
      const bobs = await bobToken();
      await tokens.revokeToken(ada, mission.id, await idOf('Bob laptop'));
      const events = await root.store.missionLogs.listEvents(missionLog.id);
      expect(events.map((e) => [e.kind, e.actorUserId, e.details])).toEqual([
        [
          'rotation',
          bob.id,
          { token_prefix: bobs.prefix, holder: 'Bob laptop', replaced_prefix: null },
        ],
        [
          'revocation',
          ada.id,
          { tokens_revoked: 1, token_prefix: bobs.prefix, holder: 'Bob laptop' },
        ],
      ]);
    });
  });

  describe('the secret of a key is shown once, to whoever made it', () => {
    it('no answer of any API read afterwards, and no row of the store, carries it', async () => {
      await bobReaches();
      const bobs = await bobToken();
      const secretPart = bobs.secret.slice(bobs.secret.lastIndexOf('_') + 1);
      expect(secretPart).toHaveLength(32);

      const readByAda = JSON.stringify([
        await root.missions.service.get(ada, mission.id),
        await root.missions.service.list(ada),
        await tokens.tokens(ada, mission.id),
        await root.audit.missionLogs.get(ada, mission.id),
        await root.audit.query.search(
          { kind: 'user', user: ada, isOperator: true },
          {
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
          },
        ),
      ]);
      expect(readByAda).toContain(bobs.prefix);
      expect(readByAda).not.toContain(secretPart);

      const tables = root.store.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        )
        .all();
      expect(tables.length).toBeGreaterThan(20);
      for (const { name } of tables) {
        const rows = JSON.stringify(root.store.db.prepare(`SELECT * FROM ${name}`).all());
        expect(rows, name).not.toContain(secretPart);
      }
      const [row] = (await root.store.missions.listTokens(mission.id)).filter(
        (t) => t.prefix === bobs.prefix,
      );
      expect(row?.hashAlg).toBe('sha256');
      expect(row?.hash).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  describe('HTTP handlers', () => {
    const post = (path: string, headers: Headers, body?: unknown) =>
      new Request(`${PUBLIC_URL}/api/missions/${mission.id}${path}`, {
        method: 'POST',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });

    it('answers each refusal with its status and a sentence', async () => {
      const { handlers } = root.missions;
      const asAda = await sessionHeaders(root, ada);
      const asCarol = await sessionHeaders(root, carol);
      const status = async (response: Promise<Response>) => {
        const res = await response;
        const body = (await res.json()) as { error?: string; message?: string };
        if (res.status >= 400) expect(body.message?.length).toBeGreaterThan(10);
        return [res.status, body.error ?? null];
      };

      // Carol does not reach the mission: it does not exist for her.
      expect(
        await status(handlers.createToken(post('/tokens', asCarol, { name: 'CI' }), mission.id)),
      ).toEqual([404, 'not-found']);
      expect(
        await status(handlers.createToken(post('/tokens', asAda, { name: 'a@b' }), mission.id)),
      ).toEqual([400, 'invalid-name']);
      expect(
        await status(
          handlers.createToken(post('/tokens', asAda, { name: 'CI', extra: 1 }), mission.id),
        ),
      ).toEqual([400, 'invalid-name']);
      expect(
        await status(
          handlers.createToken(post('/tokens', asAda, { name: 'CI runner' }), mission.id),
        ),
      ).toEqual([201, null]);
      expect(
        await status(
          handlers.createToken(post('/tokens', asAda, { name: 'CI runner' }), mission.id),
        ),
      ).toEqual([409, 'name-taken']);
      expect(
        await status(handlers.revokeToken(post('/tokens/none/revoke', asAda), mission.id, 'none')),
      ).toEqual([404, 'not-found']);
      expect(
        await status(
          handlers.replaceToken(post('/tokens/none/replace', asAda), mission.id, 'none'),
        ),
      ).toEqual([404, 'not-found']);

      expect(
        await status(handlers.revoke(post('/revoke', asAda, { prepared: 'yes' }), mission.id)),
      ).toEqual([400, 'invalid-revoke']);
      expect(
        await status(handlers.revoke(post('/revoke', asAda, ['prepared']), mission.id)),
      ).toEqual([400, 'invalid-revoke']);
      expect((await root.store.missions.getById(mission.id))?.status).toBe('active');

      expect(
        await status(handlers.revoke(post('/revoke', asAda, { prepared: true }), mission.id)),
      ).toEqual([200, null]);
      expect(
        await status(handlers.createToken(post('/tokens', asAda, { name: 'late' }), mission.id)),
      ).toEqual([409, 'mission-revoked']);
    });

    it('replacing over HTTP answers 200 with the new secret, uncached', async () => {
      const { handlers } = root.missions;
      const ci = await tokens.createToken(ada, mission.id, 'CI runner');
      if (!ci.ok) throw new Error('expected a key');
      const id = await idOf('CI runner');
      const asAda = await sessionHeaders(root, ada);
      const replaced = await handlers.replaceToken(
        post(`/tokens/${id}/replace`, asAda),
        mission.id,
        id,
      );
      expect(replaced.status).toBe(200);
      expect(replaced.headers.get('cache-control')).toBe('no-store');
      expect(await replaced.json()).toMatchObject({
        token: { secret: expect.stringMatching(SECRET_SHAPE) as string },
        rotated: true,
      });
    });

    it('refuses a request with no session, and writes nothing', async () => {
      const { handlers } = root.missions;
      const noSession = new Headers({
        origin: PUBLIC_URL,
        'content-type': 'application/json',
      });
      expect(
        (await handlers.createToken(post('/tokens', noSession, { name: 'CI' }), mission.id)).status,
      ).toBe(401);
      expect((await root.store.missions.listTokens(mission.id)).length).toBe(1);
    });
  });
});
