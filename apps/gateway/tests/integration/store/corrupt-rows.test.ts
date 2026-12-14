/**
 * A row holding a value outside the closed set of its column fails loudly: every
 * repository validates enum columns through `parseEnum` instead of casting them. The
 * values are forced in with the schema's CHECKs switched off, which is how a hand-edited
 * file or a schema drifting ahead of the code would present itself.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AdminAuditEntry } from '@vaubaan/gateway-core';
import { InvariantError, type Store } from '../../../src/server/store/index.ts';
import { openTestStore, type TestStore } from '../../support/store/testing.ts';
import { labelWith } from './mission-labels.ts';

const RISK = 'github.code-read';
const BOGUS = 'bogus';
const LATER = '2027-01-01T00:00:00.000Z';

const ADMIN_ENTRY: AdminAuditEntry = {
  kind: 'admin',
  ts: '2026-10-13T09:00:00.000Z',
  user_id: 'u1',
  act: 'share-created',
  object: { type: 'share', id: 'sh1' },
  before: null,
  after: null,
  delegated_client_id: null,
};

describe('store rows with a value outside a closed set', () => {
  let t: TestStore;
  let store: Store;
  let userId: string;
  let accountId: string;
  let missionId: string;
  /** The label the mission picks: one right, on RISK. */
  let labelId: string;

  beforeEach(async () => {
    t = openTestStore();
    store = t.store;
    userId = (
      await store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 'u',
        email: 'u@x',
      })
    ).id;
    accountId = (
      await store.accounts.create({
        service: 'github',
        owner: { kind: 'user', id: userId },
        displayName: 'gh',
        credential: null,
      })
    ).id;
    labelId = labelWith(store, accountId, [
      { riskId: RISK, quota: 1, rateLimit: 1, rateWindowSeconds: 60, gate: 'auto' },
    ]);
    missionId = (
      await store.missions.create({
        name: 'm',
        creatorUserId: userId,
        accounts: [
          {
            accountId: accountId,
            labelIds: [labelId],
          },
        ],
      })
    ).id;
  });
  afterEach(() => store.close());

  function withoutChecks(write: () => void): void {
    store.db.pragma('ignore_check_constraints = ON');
    try {
      write();
    } finally {
      store.db.pragma('ignore_check_constraints = OFF');
    }
  }

  /** Writes `BOGUS` into one column of one row, past the schema's CHECK. */
  function corrupt(table: string, column: string, keyColumn: string, key: string): void {
    withoutChecks(() => {
      const changed = store.db
        .prepare(`UPDATE ${table} SET ${column} = ? WHERE ${keyColumn} = ?`)
        .run(BOGUS, key).changes;
      expect(changed).toBe(1);
    });
  }

  async function expectLoudFailure(read: () => Promise<unknown>, column: string): Promise<void> {
    const failure: unknown = await read().then(
      () => null,
      (err: unknown) => err,
    );
    expect(failure).toBeInstanceOf(InvariantError);
    expect((failure as InvariantError).message).toBe(`${column}: unexpected value '${BOGUS}'`);
  }

  it('refuses an unknown users.status', async () => {
    corrupt('users', 'status', 'id', userId);
    await expectLoudFailure(() => store.users.getById(userId), 'users.status');
  });

  it('refuses an unknown groups.source', async () => {
    const group = await store.groups.getOrCreate('platform', 'idp', 'idp');
    corrupt('groups', 'source', 'id', group.id);
    await expectLoudFailure(() => store.groups.getById(group.id), 'groups.source');
  });

  it('refuses an unknown shares.status', async () => {
    const share = await store.shares.create({
      accountId,
      target: { kind: 'user', id: userId },
      createdByUserId: userId,
    });
    corrupt('shares', 'status', 'id', share.id);
    await expectLoudFailure(
      () => store.shares.get({ accountId: share.accountId, shareId: share.id }),
      'shares.status',
    );
  });

  it('refuses an unknown missions.status', async () => {
    corrupt('missions', 'status', 'id', missionId);
    await expectLoudFailure(() => store.missions.getById(missionId), 'missions.status');
  });

  // A mission holds no rights or resources of its own any more: its lines are the rights of
  // the labels it picks, its reach the account's rules (the old mission_resources.source and
  // mission_policy.gate are no longer read).
  it('refuses an unknown label_rights.gate, read as a line of the mission', async () => {
    corrupt('label_rights', 'gate', 'label_id', labelId);
    await expectLoudFailure(() => store.missions.getById(missionId), 'label_rights.gate');
  });

  it('refuses an unknown label_rules.operator', async () => {
    const ruled = labelWith(store, accountId, [], { when: ['name corrupt/*'] });
    corrupt('label_rules', 'operator', 'label_id', ruled);
    await expectLoudFailure(
      async () => store.accountSorting.sortingOf(accountId),
      'label_rules.operator',
    );
  });

  it('refuses an unknown mission_tokens.status', async () => {
    const { token } = await store.missions.issueToken({
      missionId,
      prefix: 'vbn_abc',
      hash: 'h',
      hashAlg: 'sha256',
      holder: { kind: 'named', name: 'CI runner' },
      createdBy: userId,
    });
    corrupt('mission_tokens', 'status', 'id', token.id);
    await expectLoudFailure(() => store.missions.listTokens(missionId), 'mission_tokens.status');
  });

  it('refuses an unknown requests.kind and an unknown requests.state', async () => {
    const claim = { missionId, kind: 'claim', riskId: RISK, expiresAt: LATER } as const;
    const byKind = await store.requests.create(claim);
    const byState = await store.requests.create(claim);
    corrupt('requests', 'kind', 'id', byKind.id);
    corrupt('requests', 'state', 'id', byState.id);
    await expectLoudFailure(() => store.requests.getById(byKind.id), 'requests.kind');
    await expectLoudFailure(() => store.requests.getById(byState.id), 'requests.state');
  });

  // `audit` is append-only (triggers refuse UPDATE), and `act` / `object_type` carry no
  // CHECK: a foreign row is inserted directly.
  function insertAdminRow(id: string, column: 'kind' | 'act' | 'object_type'): void {
    const values = { kind: 'admin', act: 'share-created', object_type: 'share', [column]: BOGUS };
    withoutChecks(() => {
      store.db
        .prepare(
          `INSERT INTO audit (id, ts, kind, user_id, act, object_type, object_id)
           VALUES (?, '2026-10-13T09:00:00.000Z', ?, 'u1', ?, ?, 'o1')`,
        )
        .run(id, values.kind, values.act, values.object_type);
    });
  }

  // An unknown `act` is history, read as `unknown-act` (`audit/history-acts.test.ts`).
  it.each(['kind', 'object_type'] as const)('refuses an unknown audit.%s', async (column) => {
    insertAdminRow('a1', column);
    await expectLoudFailure(() => store.audit.getById('a1'), `audit.${column}`);
    await expectLoudFailure(() => store.audit.list(), `audit.${column}`);
  });

  // The one loosening is the act's name: a retired act reads as `unknown-act`. Every other
  // corruption of the same row is still refused, its unknown act excusing nothing.
  function insertRetiredRow(id: string, broken: Record<string, string | null>): void {
    const row = {
      kind: 'admin',
      user_id: 'u1',
      act: 'gate-opened',
      object_type: 'mission',
      object_id: 'o1',
      before_json: null as string | null,
      ...broken,
    };
    withoutChecks(() => {
      store.db
        .prepare(
          `INSERT INTO audit (id, ts, kind, user_id, act, object_type, object_id, before_json)
           VALUES (?, '2026-10-13T09:00:00.000Z', ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, row.kind, row.user_id, row.act, row.object_type, row.object_id, row.before_json);
    });
  }

  async function failureOf(read: () => Promise<unknown>): Promise<unknown> {
    return read().then(
      () => null,
      (err: unknown) => err,
    );
  }

  it.each([
    ['an unknown object_type', { object_type: BOGUS }, 'audit.object_type: unexpected value'],
    ['a missing user', { user_id: null }, 'audit.user_id: unexpectedly null'],
    ['a missing object', { object_id: null }, 'audit.object_id: unexpectedly null'],
    ['a missing act', { act: null }, 'audit.act: unexpectedly null'],
  ] as const)('still refuses a row with a retired act and %s', async (_case, broken, message) => {
    insertRetiredRow('r1', broken);
    for (const read of [() => store.audit.getById('r1'), () => store.audit.list()]) {
      const failure = await failureOf(read);
      expect(failure).toBeInstanceOf(InvariantError);
      expect((failure as InvariantError).message).toContain(message);
    }
  });

  it('still refuses a row with a retired act and a before that is not JSON', async () => {
    insertRetiredRow('r1', { before_json: '{not json' });
    for (const read of [() => store.audit.getById('r1'), () => store.audit.list()]) {
      expect(await failureOf(read)).toBeInstanceOf(SyntaxError);
    }
  });

  it('reads a well-formed row with a retired act as a plain one', async () => {
    insertRetiredRow('r1', {});
    expect(await store.audit.getById('r1')).toMatchObject({
      act: 'unknown-act',
      stored_act: 'gate-opened',
      object: { type: 'mission', id: 'o1' },
    });
  });

  it('still reads an administrative entry the gateway wrote', async () => {
    const record = await store.audit.append(ADMIN_ENTRY);
    expect(await store.audit.getById(record.id)).toMatchObject({
      act: 'share-created',
      object: { type: 'share', id: 'sh1' },
    });
  });

  it('a corrupt request aborts a claim decision without writing anything', async () => {
    const request = await store.requests.create({
      missionId,
      kind: 'claim',
      riskId: RISK,
      expiresAt: LATER,
    });
    corrupt('requests', 'state', 'id', request.id);
    let applied = false;
    await expect(
      store.requests.decideClaim(request.id, userId, () => {
        applied = true;
        return { state: 'granted', decision: {} };
      }),
    ).rejects.toBeInstanceOf(InvariantError);
    expect(applied).toBe(false);
    const raw = store.db
      .prepare<[string], { state: string }>('SELECT state FROM requests WHERE id = ?')
      .get(request.id);
    expect(raw?.state).toBe(BOGUS);
  });
});
