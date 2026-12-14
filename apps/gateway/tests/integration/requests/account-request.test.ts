/**
 * One more account (spec §3.3 bis; intent "Answer a request for one more account"). The agent
 * asks by service id and a reason (`vaubaan__request_account`); the request reaches the
 * validators of that service's accounts the mission's creator can use and the mission does
 * not hold. Its edges:
 *
 *   1. blind   the agent's answer is byte-identical whatever exists: no usable account, one,
 *              several, all already held;
 *   2. none    with no usable account, a row is written (the cap counts it) that nobody reads;
 *   3. who     only validators of a reached account read and answer it: not the owner of an
 *              account the creator cannot use, not a validator of an account the mission holds;
 *   4. yes     adds exactly that account with the picked label, judged as the creator's edit,
 *              a version by the validator and an audit entry; "open", a label of another
 *              account and a resource are refused, and so is a yes the creator could not make;
 *   5. no      a refusal, or the expiry, changes nothing;
 *   6. flood   an open request for the same service is reused; ten new requests per mission
 *              per 24 hours, counted whether or not anyone receives them.
 *
 * The Depot rig: Ada's "Depot main" (A) is in the mission, label `staging`. Ada also owns
 * "Depot second" (B, shared with Bob, label `beta`); Carol owns "Depot carol" (C), which Ada
 * cannot use. Dan is given a share of A only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { ACCOUNT_REQUEST_SENT } from '../../../src/server/execution/account-request';
import type { AccountRecord, UserRecord } from '../../../src/server/store/types';
import {
  DEPOT,
  depotSecret,
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';

const ASK = 'vaubaan__request_account';
const READ_TOOL = 'depot__read_item';
const READ = 'depot.read';
const reads = { [READ]: 'auto' as const };

function answer(body: RpcBody): unknown {
  const content = body.result?.content as { text: string }[] | undefined;
  if (!content?.[0]) throw new Error(JSON.stringify(body));
  return JSON.parse(content[0].text);
}

describe('one more account: the agent asks by service, a validator adds one', () => {
  let rig: ExecutionInstance;
  let ids: Record<string, string>;
  let second: AccountRecord;
  let secondIds: Record<string, string>;
  let carols: AccountRecord;
  let mission: IssuedMission;
  let bob: UserRecord;
  let carol: UserRecord;
  let dan: UserRecord;

  const person = (name: string) =>
    rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: `idp|${name}`,
      email: `${name}@example.com`,
      displayName: name,
    });

  async function depotAccount(owner: UserRecord, name: string, space: string) {
    const account = await rig.root.store.accounts.create({
      service: DEPOT,
      owner: { kind: 'user', id: owner.id },
      displayName: name,
      credential: serializeSecret(depotSecret(`sk-depot-${space}`)),
    });
    await rig.root.store.accounts.syncDiscoveredResources(account.id, [
      { ref: space, displayName: space, serviceLabel: 'staging' },
    ]);
    return account;
  }

  async function issued(labels: readonly string[]): Promise<IssuedMission> {
    const result = await rig.root.missions.service.issue(rig.ada, {
      name: 'Reads staging',
      accounts: [{ account_id: rig.account.id, labels: [...labels] }],
      expires_at: null,
    });
    if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
    return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
  }

  beforeEach(async () => {
    rig = await executionInstance();
    ids = sortAccount(rig.root.store, rig.account.id, {
      labels: {
        staging: { when: ['identifier app-staging'], rights: reads },
        prod: { when: ['identifier app-prod'], rights: reads },
      },
    });
    mission = await issued(['staging']);
    bob = await person('bob');
    carol = await person('carol');
    dan = await person('dan');
    second = await depotAccount(rig.ada, 'Depot second', 'beta');
    secondIds = sortAccount(rig.root.store, second.id, {
      labels: { beta: { when: ['identifier beta'], rights: reads } },
    });
    carols = await depotAccount(carol, 'Depot carol', 'gamma');
    sortAccount(rig.root.store, carols.id, {
      labels: { gamma: { when: ['identifier gamma'], rights: reads } },
    });
    await rig.root.store.shares.create({
      accountId: second.id,
      target: { kind: 'user', id: bob.id },
      createdByUserId: rig.ada.id,
    });
    await rig.root.store.shares.create({
      accountId: rig.account.id,
      target: { kind: 'user', id: dan.id },
      createdByUserId: rig.ada.id,
    });
  });
  afterEach(async () => {
    await rig.close();
  });

  const ask = (by: IssuedMission, service: string, reason = 'The task deploys there too.') =>
    rig.call(by, ASK, { service, reason });
  /** The one request for an account the mission holds, as the store reads it. */
  const accountRequests = async (of: IssuedMission = mission) =>
    (await rig.root.store.requests.listForMission(of.mission.id)).filter(
      (r) => r.kind === 'account',
    );
  const asked = async (): Promise<string> => {
    await ask(mission, DEPOT);
    const [request] = await accountRequests();
    return request!.id;
  };
  const picks = async () =>
    (await rig.root.store.missions.getById(mission.mission.id))!.accounts
      .map((c) => ({ account: c.accountId, labels: [...c.labelIds].sort() }))
      .sort((a, b) => a.account.localeCompare(b.account));
  const versions = () => rig.root.store.missionVersions.list(mission.mission.id);
  const inboxIds = async (user: UserRecord) =>
    (await rig.root.requests.service.inbox(user)).map((r) => r.id);

  it('edge 1: the agent reads the same bytes whatever exists, held or not, with no id', async () => {
    const results: unknown[] = [];
    // No account of the service at all.
    results.push((await ask(mission, 'nowhere')).result);
    // One usable account the mission does not hold (B), Carol's unusable one.
    results.push((await ask(mission, DEPOT)).result);
    // Several: a third account of Ada's.
    await depotAccount(rig.ada, 'Depot third', 'delta');
    const other = await issued(['prod']);
    results.push((await ask(other, DEPOT)).result);
    // Every usable account already held: none reached.
    const all = await rig.root.missions.service.issue(rig.ada, {
      name: 'Holds every Depot account',
      accounts: [
        { account_id: rig.account.id, labels: ['staging'] },
        { account_id: second.id, labels: ['beta'] },
      ],
      expires_at: null,
    });
    if (!all.ok) throw new Error(JSON.stringify(all));
    const holding = { mission: all.mission, token: all.token.secret, prefix: all.token.prefix };
    results.push((await ask(holding, DEPOT)).result);
    // The same request again: reused.
    results.push((await ask(mission, DEPOT)).result);

    const expected = {
      content: [{ type: 'text', text: JSON.stringify(ACCOUNT_REQUEST_SENT) }],
    };
    for (const result of results) expect(result).toEqual(expected);
    expect(Object.keys(ACCOUNT_REQUEST_SENT)).toEqual(['status', 'hint']);
  });

  it('edge 2: with no usable account, the row is written and nobody reads it', async () => {
    await ask(mission, 'nowhere');
    const [request] = await accountRequests();
    expect(request).toMatchObject({ kind: 'account', service: 'nowhere', accountId: null });
    for (const user of [rig.ada, bob, carol, dan]) {
      expect(await inboxIds(user)).toEqual([]);
      expect(await rig.root.requests.service.openCount(user)).toBe(0);
      expect(await rig.root.requests.service.view(user, request!.id)).toMatchObject({
        outcome: 'forbidden',
      });
    }
  });

  it('edge 3: only validators of a reached account read and answer it', async () => {
    const requestId = await asked();
    // B is reached: Ada and Bob validate it.
    expect(await inboxIds(rig.ada)).toEqual([requestId]);
    expect(await inboxIds(bob)).toEqual([requestId]);
    // C: Carol validates it, but the creator cannot use it. A: Dan validates it, but the
    // mission holds it.
    for (const outsider of [carol, dan]) {
      expect(await inboxIds(outsider)).toEqual([]);
      expect(await rig.root.requests.service.view(outsider, requestId)).toMatchObject({
        outcome: 'forbidden',
      });
      expect(
        await rig.root.requests.service.decide(outsider, requestId, { resolution: 'refuse' }),
      ).toEqual({ ok: false, reason: 'forbidden' });
    }
    // Bob reads the accounts he answers for, each with the labels a yes may give.
    const view = await rig.root.requests.service.view(bob, requestId);
    expect(view).toMatchObject({
      outcome: 'ok',
      view: {
        kind: 'account',
        service: { id: DEPOT },
        reason: 'The task deploys there too.',
        accounts: [{ id: second.id, name: 'Depot second' }],
      },
    });
    const labels =
      view.outcome === 'ok' && view.view.kind === 'account' ? view.view.accounts[0]!.labels : [];
    expect(labels.map((l) => l.name)).toContain('beta');
    expect(labels.map((l) => l.name)).not.toContain('*open');
  });

  it('edge 4: a yes adds exactly that account with the picked label, a version by the validator, an audit entry', async () => {
    const requestId = await asked();
    const before = await versions();
    const decided = await rig.root.requests.service.decide(bob, requestId, {
      resolution: 'grant',
      account_id: second.id,
      label_id: secondIds.beta,
    });
    expect(decided).toMatchObject({ ok: true, request: { state: 'granted' } });
    expect(await picks()).toEqual(
      [
        { account: rig.account.id, labels: [ids.staging] },
        { account: second.id, labels: [secondIds.beta] },
      ].sort((a, b) => a.account.localeCompare(b.account)),
    );
    const after = await versions();
    expect(after).toHaveLength(before.length + 1);
    expect(after[0]).toMatchObject({
      cause: 'permission-request',
      author: { kind: 'person', userId: bob.id },
    });
    const audit = await rig.root.store.audit.list({ act: 'account-request-granted' });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      user_id: bob.id,
      object: { type: 'request', id: requestId },
      after: {
        mission_id: mission.mission.id,
        service: DEPOT,
        account_id: second.id,
        label_id: secondIds.beta,
      },
    });
    // The granted request still reads for its validator, on the account it added.
    expect(await rig.root.requests.service.view(bob, requestId)).toMatchObject({
      outcome: 'ok',
      view: { accounts: [{ id: second.id }] },
    });
  });

  it('edge 4: "open", a label of another account, a resource and an unreached account are refused, writing nothing', async () => {
    const requestId = await asked();
    const before = await picks();
    const open = rig.root.store.accountSorting
      .sortingOf(second.id)
      .labels.find((l) => l.builtin === 'open');
    // "open": the creator's own edit could not pick it, so the yes is refused as that edit is.
    expect(
      await rig.root.requests.service.decide(rig.ada, requestId, {
        resolution: 'grant',
        account_id: second.id,
        label_id: open!.id,
      }),
    ).toMatchObject({ ok: false, reason: 'invalid', problem: { code: 'edit-refused' } });
    const tries = [
      { account_id: second.id, label_id: ids.prod },
      { account_id: second.id, label_id: 'beta' },
      { account_id: second.id, label_id: '' },
      { account_id: carols.id, label_id: secondIds.beta },
      { account_id: rig.account.id, label_id: ids.prod },
    ];
    for (const body of tries) {
      const decided = await rig.root.requests.service.decide(rig.ada, requestId, {
        resolution: 'grant',
        ...body,
      });
      expect(decided, JSON.stringify(body)).toMatchObject({ ok: false, reason: 'invalid' });
    }
    expect(await picks()).toEqual(before);
    expect((await rig.root.store.requests.getById(requestId))?.state).toBe('open');
  });

  it('edge 4: a yes the creator’s own edit could not make is refused, and writes nothing', async () => {
    const requestId = await asked();
    rig.root.store.db.prepare("UPDATE accounts SET status = 'expired' WHERE id = ?").run(second.id);
    const before = await versions();
    const decided = await rig.root.requests.service.decide(bob, requestId, {
      resolution: 'grant',
      account_id: second.id,
      label_id: secondIds.beta,
    });
    expect(decided).toMatchObject({
      ok: false,
      reason: 'invalid',
      problem: { code: 'edit-refused' },
    });
    expect(await versions()).toHaveLength(before.length);
    expect(await picks()).toEqual([{ account: rig.account.id, labels: [ids.staging] }]);
  });

  for (const ended of ['revoked', 'expired'] as const) {
    it(`edge 5: a yes on a mission ${ended} since the ask is refused, writing nothing`, async () => {
      const requestId = await asked();
      if (ended === 'revoked') {
        expect(await rig.root.missions.service.revoke(rig.ada, mission.mission.id)).toMatchObject({
          ok: true,
        });
      } else {
        rig.root.store.db
          .prepare('UPDATE missions SET expires_at = ? WHERE id = ?')
          .run('2000-01-01T00:00:00.000Z', mission.mission.id);
      }
      const before = { picks: await picks(), versions: (await versions()).length };
      const decided = await rig.root.requests.service.decide(bob, requestId, {
        resolution: 'grant',
        account_id: second.id,
        label_id: secondIds.beta,
      });
      expect(decided).toMatchObject({
        ok: false,
        reason: 'invalid',
        problem: { code: ended === 'revoked' ? 'mission-closed' : 'mission-expired' },
      });
      expect({ picks: await picks(), versions: (await versions()).length }).toEqual(before);
      expect(await rig.root.store.audit.list({ act: 'account-request-granted' })).toHaveLength(0);
    });
  }

  it('edge 5: a no, or the expiry, changes nothing', async () => {
    const requestId = await asked();
    const before = { picks: await picks(), versions: (await versions()).length };
    expect(
      await rig.root.requests.service.decide(bob, requestId, { resolution: 'refuse' }),
    ).toMatchObject({
      ok: true,
      request: { state: 'refused' },
    });
    expect({ picks: await picks(), versions: (await versions()).length }).toEqual(before);

    // A new request, expired before its answer: the yes is refused, nothing written.
    await ask(mission, DEPOT, 'Asked again.');
    const open = (await accountRequests()).find((r) => r.state === 'open')!;
    rig.root.store.db
      .prepare('UPDATE requests SET expires_at = ? WHERE id = ?')
      .run('2000-01-01T00:00:00.000Z', open.id);
    const late = await rig.root.requests.service.decide(bob, open.id, {
      resolution: 'grant',
      account_id: second.id,
      label_id: secondIds.beta,
    });
    expect(late).toMatchObject({ ok: false });
    expect({ picks: await picks(), versions: (await versions()).length }).toEqual(before);
  });

  it('edge 6: the same service reuses the open request; the eleventh new one in 24 hours is refused, received or not', async () => {
    await ask(mission, DEPOT);
    await ask(mission, DEPOT);
    expect(await accountRequests()).toHaveLength(1);
    // Nine more services nobody has an account of: counted all the same.
    for (let i = 0; i < 9; i += 1) {
      expect(answer(await ask(mission, `nowhere-${i}`))).toEqual(ACCOUNT_REQUEST_SENT);
    }
    expect(await accountRequests()).toHaveLength(10);
    const refused = await ask(mission, 'nowhere-10');
    expect(refused.result?.isError).toBe(true);
    expect(answer(refused)).toEqual({ error: 'rate-limited' });
    expect(await accountRequests()).toHaveLength(10);
    // The cap is the one requests for a call and for a label share.
    const call = await rig.call(mission, READ_TOOL, { space: 'app-prod' });
    expect(call.error?.data?.code).toBe('resource-not-in-mission');
    const label = await rig.call(mission, 'vaubaan__request_permission', {
      refusal_id: String(call.error?.data?.refusal_id),
      reason: 'prod too',
    });
    expect(answer(label)).toEqual({ error: 'rate-limited' });
  });
});
