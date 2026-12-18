/**
 * Missions: accounts with resource selection, policy rows checked against the catalog,
 * tokens — one name each, replaced or revoked on its own. Spec §0 "Mission token"; §2.2,
 * §3.2; ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  InvariantError,
  LabelNotOfAccountError,
  TokenNotIssuableError,
  type Store,
} from '../../../src/server/store/index.ts';
import {
  firstLabelOf,
  flatLines,
  openTestStore,
  type TestStore,
} from '../../support/store/testing.ts';
import { labelWith, type LineInput } from './mission-labels.ts';

const WEEK = 7 * 86_400;
const POLICY: LineInput[] = [
  { riskId: 'github.code-read', quota: 100, rateLimit: 30, rateWindowSeconds: 60, gate: 'auto' },
  {
    riskId: 'github.merge-protected',
    quota: 2,
    rateLimit: 1,
    rateWindowSeconds: 600,
    gate: 'approval',
  },
];

describe('missions repository', () => {
  let t: TestStore;
  let store: Store;
  let creator: string;
  let account: string;
  let otherAccount: string;
  /** The label of the GitHub account carrying POLICY, which `create` picks. */
  let rights: string;

  beforeEach(async () => {
    t = openTestStore();
    store = t.store;
    creator = (
      await store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 'c',
        email: 'c@x',
      })
    ).id;
    account = (
      await store.accounts.create({
        service: 'github',
        firstUserId: creator,
        displayName: 'gh',
        credential: null,
      })
    ).id;
    rights = labelWith(store, account, POLICY, { periodSeconds: WEEK });
    otherAccount = (
      await store.accounts.create({
        service: 'supabase',
        firstUserId: creator,
        displayName: 'sb',
        credential: null,
      })
    ).id;
  });
  afterEach(() => store.close());

  function create(overrides: Partial<Parameters<Store['missions']['create']>[0]> = {}) {
    return store.missions.create({
      name: 'Ship feature X',
      creatorUserId: creator,
      accounts: [{ accountId: account, labelIds: [rights] }],
      ...overrides,
    });
  }

  it('creates a mission with its accounts and the lines of the labels it picks', async () => {
    const m = await create({ expiresAt: '2026-12-31T00:00:00.000Z' });
    expect(m).toMatchObject({
      name: 'Ship feature X',
      creatorUserId: creator,
      status: 'active',
      periodAnchor: '2026-10-13T09:00:00.000Z',
      expiresAt: '2026-12-31T00:00:00.000Z',
      issuedByMissionId: null,
      issuedViaClientName: null,
    });
    expect(m.accounts).toEqual([{ accountId: account, labelIds: [rights] }]);
    // Its lines are the label's rights, each on the label's period.
    expect(flatLines(m)).toEqual(POLICY.map((line) => ({ ...line, periodSeconds: WEEK })));
    expect(m.lines.map((l) => l.holdingId)).toEqual([rights, rights]);
    expect(
      store.db
        .prepare<[string], { n: number }>(
          'SELECT COUNT(*) AS n FROM mission_labels WHERE mission_id = ?',
        )
        .get(m.id)?.n,
    ).toBe(1);
    expect(await store.missions.getById(m.id)).toEqual(m);
    expect((await store.missions.listForCreator(creator)).map((x) => x.id)).toEqual([m.id]);
    expect((await store.missions.listForAccount(account)).map((x) => x.id)).toEqual([m.id]);
  });

  it('refuses a mission with no account, on create and on edit: nothing written', async () => {
    const count = (table: string) =>
      store.db.prepare<[], { n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n;
    await expect(create({ accounts: [] })).rejects.toThrow(
      new InvariantError('a mission carries at least one account'),
    );
    expect(count('missions')).toBe(0);
    expect(count('mission_versions')).toBe(0);

    const m = await create();
    await expect(
      store.missions.edit(m.id, {
        actorUserId: creator,
        unchanged: () => true,
        name: 'Ship nothing',
        expiresAt: null,
        accounts: [],
        summary: () => ({ kind: 'mission-changed', details: {} }) as never,
      }),
    ).rejects.toBeInstanceOf(InvariantError);
    expect(await store.missions.getById(m.id)).toEqual(m);
    expect(count('mission_versions')).toBe(1);
  });

  it('records the labels picked per account', async () => {
    const supabase = labelWith(store, otherAccount, []);
    const m = await create({
      accounts: [
        { accountId: account, labelIds: [rights] },
        { accountId: otherAccount, labelIds: [supabase] },
      ],
    });
    const byId = (a: { accountId: string }, b: { accountId: string }) =>
      a.accountId.localeCompare(b.accountId);
    expect([...m.accounts].sort(byId)).toEqual(
      [
        { accountId: account, labelIds: [rights] },
        { accountId: otherAccount, labelIds: [supabase] },
      ].sort(byId),
    );
    expect((await store.missions.getById(m.id))?.accounts).toEqual(m.accounts);
  });

  it('picks several labels of one account once each, as holdings in the order of its labels', async () => {
    const web = labelWith(store, account, []);
    // Picked out of order and twice: stored once each, in the account's order.
    const m = await create({ accounts: [{ accountId: account, labelIds: [web, rights, web] }] });
    expect(m.accounts).toEqual([{ accountId: account, labelIds: [rights, web] }]);
    expect(m.holdings.map((h) => [h.id, h.accountId, h.position])).toEqual([
      [rights, account, 1],
      [web, account, 2],
    ]);
    expect((await store.missions.getById(m.id))?.accounts).toEqual(m.accounts);
  });

  it('refuses a label of another account, and writes nothing', async () => {
    const supabase = labelWith(store, otherAccount, []);
    await expect(
      create({ accounts: [{ accountId: account, labelIds: [rights, supabase] }] }),
    ).rejects.toMatchObject({
      constructor: LabelNotOfAccountError,
      accountId: account,
      labelId: supabase,
    });
    await expect(
      create({ accounts: [{ accountId: account, labelIds: ['no-such-label'] }] }),
    ).rejects.toBeInstanceOf(LabelNotOfAccountError);
    expect(await store.missions.listForCreator(creator)).toEqual([]);
  });

  it('transitions status', async () => {
    const m = await create();
    const revoked = await store.missions.setStatus(m.id, 'revoked');
    expect(revoked.status).toBe('revoked');
    expect(revoked.closedAt).toBe(t.clock.now().toISOString());
    await expect(store.missions.setStatus('missing', 'expired')).rejects.toThrow(/not found/);
  });

  // ── Tokens: one name each ──────────────────────────────────────────────────

  function issue(missionId: string, prefix: string, name: string, replacing?: string) {
    return store.missions.issueToken({
      missionId,
      prefix,
      hash: `hash-of-${prefix}`,
      hashAlg: 'argon2id',
      name,
      createdBy: creator,
      ...(replacing === undefined ? {} : { replacing }),
    });
  }

  it('issues one active token per name; replacing one retires it and keeps its name, the others untouched', async () => {
    const m = await create();

    const first = await issue(m.id, 'vbn_live_aaaa', 'key of c@x');
    expect(first.token).toMatchObject({
      status: 'active',
      name: 'key of c@x',
      createdBy: creator,
      lastUsedAt: null,
    });
    expect(first.replaced).toBeNull();
    const found = await store.missions.findTokenByPrefix('vbn_live_aaaa');
    expect(found?.token.id).toBe(first.token.id);
    expect(found?.mission.id).toBe(m.id);
    const bobs = await issue(m.id, 'vbn_live_bob1', 'Bob laptop');
    const ci = await issue(m.id, 'vbn_live_ci01', 'CI runner');

    t.clock.advance(1000);
    const second = await issue(m.id, 'vbn_live_bbbb', 'key of c@x', first.token.id);
    expect(second.replaced?.id).toBe(first.token.id);
    const tokens = await store.missions.listTokens(m.id);
    expect(tokens.map((x) => [x.prefix, x.status])).toEqual([
      ['vbn_live_aaaa', 'rotated'],
      ['vbn_live_bob1', 'active'],
      ['vbn_live_ci01', 'active'],
      ['vbn_live_bbbb', 'active'],
    ]);
    expect(tokens[0]?.retiredAt).toBe(t.clock.now().toISOString());
    expect(
      await store.missions.getToken({ missionId: m.id, tokenId: bobs.token.id }),
    ).toMatchObject({ status: 'active' });
    expect(await store.missions.getToken({ missionId: m.id, tokenId: ci.token.id })).toMatchObject({
      status: 'active',
      name: 'CI runner',
    });
    // Replacing a retired token, or under another name, is refused.
    await expect(issue(m.id, 'p-x', 'key of c@x', first.token.id)).rejects.toBeInstanceOf(
      TokenNotIssuableError,
    );
    await expect(issue(m.id, 'p-y', 'other', ci.token.id)).rejects.toBeInstanceOf(
      TokenNotIssuableError,
    );

    expect(await store.missions.revokeTokens(m.id)).toBe(3);
    expect((await store.missions.findTokenByPrefix('vbn_live_bbbb'))?.token.status).toBe('revoked');
    expect(await store.missions.findTokenByPrefix('unknown')).toBeNull();
    expect(await store.missions.getToken({ missionId: m.id, tokenId: 'unknown' })).toBeNull();
  });

  it('revokes one token on its own; the others keep working', async () => {
    const m = await create();
    const mine = await issue(m.id, 'p-mine', 'key of c@x');
    const ci = await issue(m.id, 'p-ci', 'CI runner');
    t.clock.advance(1000);
    const revoked = await store.missions.revokeToken({ missionId: m.id, tokenId: ci.token.id });
    expect(revoked).toMatchObject({ status: 'revoked', retiredAt: t.clock.now().toISOString() });
    // Idempotent: nothing is written the second time.
    expect(await store.missions.revokeToken({ missionId: m.id, tokenId: ci.token.id })).toBeNull();
    expect(await store.missions.revokeToken({ missionId: m.id, tokenId: 'unknown' })).toBeNull();
    // A token named with another mission is not there: read as missing, nothing written.
    const other = await create();
    expect(
      await store.missions.getToken({ missionId: other.id, tokenId: mine.token.id }),
    ).toBeNull();
    expect(
      await store.missions.revokeToken({ missionId: other.id, tokenId: mine.token.id }),
    ).toBeNull();
    expect(
      await store.missions.markTokenUsed({ missionId: other.id, tokenId: mine.token.id }, 60),
    ).toBe(false);
    expect(
      (await store.missions.getToken({ missionId: m.id, tokenId: mine.token.id }))?.status,
    ).toBe('active');
    // The name is free again once its token is retired.
    await expect(issue(m.id, 'p-ci-2', 'CI runner')).resolves.toMatchObject({
      replaced: null,
    });
  });

  it('a name identifies one active token: a second one is refused, and nothing is retired', async () => {
    const m = await create();
    await issue(m.id, 'p-ci', 'CI runner');
    await expect(issue(m.id, 'p-ci-2', 'CI runner')).rejects.toBeInstanceOf(TokenNotIssuableError);
    expect((await store.missions.findTokenByPrefix('p-ci'))?.token.status).toBe('active');
    expect(await store.missions.findTokenByPrefix('p-ci-2')).toBeNull();
    // Another mission may use the same name.
    const other = await create({ name: 'Other' });
    await expect(issue(other.id, 'p-ci-3', 'CI runner')).resolves.toBeDefined();
  });

  it('the schema enforces one active token per name, a name that is not empty, and unique prefixes', async () => {
    const m = await create();
    await issue(m.id, 'p1', 'key of c@x');
    const insert = (id: string, prefix: string, name: string | null, status = 'active') =>
      store.db
        .prepare(
          `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, name,
             created_by, created_at)
           VALUES (?, ?, ?, 'h', 'sha256', ?, ?, ?, '2026-10-13T00:00:00.000Z')`,
        )
        .run(id, m.id, prefix, status, name, creator);
    // A second active token of the same name.
    expect(() => insert('t2', 'p2', 'key of c@x')).toThrow(/UNIQUE/);
    // A retired one of that name is fine.
    expect(() => insert('t3', 'p3', 'key of c@x', 'rotated')).not.toThrow();
    // A name is required and not empty.
    expect(() => insert('t4', 'p4', null)).toThrow(/NOT NULL/);
    expect(() => insert('t5', 'p5', '')).toThrow(/CHECK/);
    // A prefix is unique across every mission and status.
    await expect(issue(m.id, 'p1', 'CI')).rejects.toThrow(/UNIQUE/);
    expect((await store.missions.findTokenByPrefix('p1'))?.token.status).toBe('active');
  });

  it('stores a hash, never a secret: no column of a token row can give the bearer back', async () => {
    const m = await create();
    await issue(m.id, 'p1', 'key of c@x');
    const columns = store.db
      .prepare<[], { name: string }>("SELECT name FROM pragma_table_info('mission_tokens')")
      .all()
      .map((c) => c.name)
      .sort();
    expect(columns).toEqual([
      'created_at',
      'created_by',
      'expires_at',
      'hash',
      'hash_alg',
      'id',
      'last_used_at',
      'mission_id',
      'name',
      'prefix',
      'retired_at',
      'status',
    ]);
  });

  it('records the last use of a token at most once per granularity', async () => {
    const m = await create();
    const { token } = await issue(m.id, 'p1', 'key of c@x');
    expect(await store.missions.markTokenUsed({ missionId: m.id, tokenId: token.id }, 60)).toBe(
      true,
    );
    const first = t.clock.now().toISOString();
    expect(
      (await store.missions.getToken({ missionId: m.id, tokenId: token.id }))?.lastUsedAt,
    ).toBe(first);
    t.clock.advance(30_000);
    expect(await store.missions.markTokenUsed({ missionId: m.id, tokenId: token.id }, 60)).toBe(
      false,
    );
    expect(
      (await store.missions.getToken({ missionId: m.id, tokenId: token.id }))?.lastUsedAt,
    ).toBe(first);
    t.clock.advance(31_000);
    expect(await store.missions.markTokenUsed({ missionId: m.id, tokenId: token.id }, 60)).toBe(
      true,
    );
    expect(
      (await store.missions.getToken({ missionId: m.id, tokenId: token.id }))?.lastUsedAt,
    ).toBe(t.clock.now().toISOString());
    expect(await store.missions.markTokenUsed({ missionId: m.id, tokenId: 'unknown' }, 60)).toBe(
      false,
    );
  });

  it('a token is inserted only for a mission that serves and under a name no working token carries, checked in the insert', async () => {
    const m = await create();
    const refusal = async (run: Promise<unknown>): Promise<string> => {
      try {
        await run;
      } catch (err) {
        if (err instanceof TokenNotIssuableError) return err.reason;
        throw err;
      }
      return 'issued';
    };
    const tokensOf = async (): Promise<number> => (await store.missions.listTokens(m.id)).length;

    expect(await refusal(issue(m.id, 'p-1', 'ci'))).toBe('issued');
    expect(await refusal(issue(m.id, 'p-2', 'ci'))).toBe('name-taken');
    expect(await refusal(issue(m.id, 'p-3', 'key of c@x'))).toBe('issued');

    // The mission no longer serves: nobody gets a token.
    await store.missions.setStatus(m.id, 'revoked');
    for (const name of ['other', 'key of c@x']) {
      expect(await refusal(issue(m.id, 'p-9', name))).toBe('mission-not-active');
    }
    expect(await tokensOf()).toBe(2);
  });

  it('the decision reads the rights of the picked labels inside its transaction', async () => {
    const m = await create();
    const seen = await store.missionLogs.decideAndDecrement(
      { missionId: m.id, riskIds: ['github.code-read'], periodStart: m.periodAnchor },
      (ctx) => ({ allow: false, limits: ctx.limits }),
    );
    expect([...seen.outcome.limits]).toEqual([
      [
        `${firstLabelOf(m)}::github.code-read`,
        { quota: 100, rateLimit: 30, rateWindowSeconds: 60, gate: 'auto' },
      ],
    ]);
  });

  describe('edit (ADR mission-editable-after-issuance)', () => {
    const summary = (closed: number) =>
      ({
        kind: 'mission-changed',
        details: {
          name_changed: true,
          expiry_changed: false,
          accounts_added: 1,
          accounts_removed: 0,
          resources_added: 1,
          resources_removed: 0,
          scopes_changed: 1,
          permissions_added: ['supabase[staging].bulk-row-write'],
          permissions_removed: ['github.merge-protected'],
          limits: [],
          gates: [],
          requests_closed: closed,
        },
      }) as const;

    it('makes the mission the edited state in one transaction, with its summary event', async () => {
      const m = await create();
      // A mission log, so the events have somewhere to go.
      await store.missionLogs.decideAndDecrement(
        { missionId: m.id, riskIds: ['github.code-read'], periodStart: m.periodAnchor },
        () => ({ allow: true }),
      );
      const staging = labelWith(store, otherAccount, [
        {
          riskId: 'supabase[staging].bulk-row-write',
          quota: 5,
          rateLimit: 5,
          rateWindowSeconds: 60,
          gate: 'auto',
        },
      ]);
      const result = await store.missions.edit(m.id, {
        actorUserId: creator,
        unchanged: () => true,
        name: 'Ship feature Y',
        expiresAt: null,
        accounts: [
          { accountId: account, labelIds: [rights] },
          { accountId: otherAccount, labelIds: [staging] },
        ],
        summary,
      });
      expect(result?.before.name).toBe('Ship feature X');
      expect(result?.mission).toMatchObject({ name: 'Ship feature Y' });
      expect(result?.mission.accounts).toEqual([
        { accountId: account, labelIds: [rights] },
        { accountId: otherAccount, labelIds: [staging] },
      ]);
      // The kept label is the same holding: its counters follow it.
      expect(firstLabelOf(result!.mission, account)).toBe(firstLabelOf(m, account));
      expect(result?.mission.lines.map((p) => p.riskId).sort()).toEqual([
        'github.code-read',
        'github.merge-protected',
        'supabase[staging].bulk-row-write',
      ]);
      const missionLog = await store.missionLogs.getByMission(m.id);
      const events = missionLog ? await store.missionLogs.listEvents(missionLog.id) : [];
      expect(events.map((e) => [e.kind, e.riskId])).toEqual([['mission-changed', null]]);
      expect(events[0]?.details).toMatchObject({ name_changed: true, requests_closed: 0 });
    });

    it('writes nothing when the state it was judged against moved, or for anyone who does not reach the mission', async () => {
      const m = await create();
      const input = {
        actorUserId: creator,
        unchanged: () => false,
        name: 'Never',
        expiresAt: null,
        accounts: m.accounts,
        summary,
      };
      expect(await store.missions.edit(m.id, input)).toBeNull();
      expect(
        await store.missions.edit(m.id, {
          ...input,
          unchanged: () => true,
          actorUserId: 'someone-else',
        }),
      ).toBeNull();
      expect((await store.missions.getById(m.id))?.name).toBe('Ship feature X');
      await store.missions.setStatus(m.id, 'revoked');
      expect(await store.missions.edit(m.id, { ...input, unchanged: () => true })).toBeNull();
    });

    it('refuses a label it adds that is not of the account, and writes nothing', async () => {
      const m = await create();
      const supabase = labelWith(store, otherAccount, []);
      await expect(
        store.missions.edit(m.id, {
          actorUserId: creator,
          unchanged: () => true,
          name: 'Never',
          expiresAt: null,
          accounts: [{ accountId: account, labelIds: [rights, supabase] }],
          summary,
        }),
      ).rejects.toBeInstanceOf(LabelNotOfAccountError);
      expect(await store.missions.getById(m.id)).toEqual(m);
    });
  });
});
