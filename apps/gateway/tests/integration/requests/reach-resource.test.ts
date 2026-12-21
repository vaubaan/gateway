/**
 * Reach this resource (spec §3.3 bis, §3.4; ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it; P852, option B). A call
 * refused `label-not-in-mission` raises a "reach this resource" request citing only the type and
 * the ref the call gave, whose id and URL the refusal carries. A person who answers it reads,
 * on their own accounts, where the resource is; here, in a label the mission does not hold, so a
 * yes adds that label (`reach-resource-screen.test.ts` holds the other findings). Its edges:
 *
 *   1. raised   cites what the call gave, never the server's reading; the same refusal again
 *               reuses the open request; past the daily cap none is raised, and it says so;
 *   3. self     the instance's own resource: the common refusal, its request only refused;
 *   4. yes      adds exactly the label the answerer's account holds it in (and that account,
 *               should the mission not hold it), a version authored by the user who answered
 *               (`permission-request`), an audit entry; the refused call then passes;
 *   5. no       a refusal changes nothing in the mission;
 *   6. who      the users of the mission's accounts of the service and its creator answer,
 *               nobody else; a yes adding a label also needs a user who reaches the mission.
 *
 * The Depot rig: Ada's account, sorted here into `staging` (app-staging), `prod` (app-prod)
 * and `scratch` (scratch), each accepting reads. The mission picks `staging`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { DAILY_CAP } from '../../../src/server/store/repositories/request-raise';
import {
  DEPOT,
  depotSecret,
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { keyRotation } from '../../support/store/key-rotation';
import { sortAccount } from '../../support/store/labels';
import type { UserRecord } from '../../../src/server/store/types';
import { citedBy } from '../../support/requests/rig';

const READ_TOOL = 'depot__read_item';
const READ = 'depot.read';
const ON_SCRATCH = { space: 'scratch', item: 'notes' };

/** The request a refused call raised: its id, read off the refusal. */
function raisedBy(refused: RpcBody): string {
  expect(refused.error?.data?.code).toBe('label-not-in-mission');
  const id = refused.error?.data?.request_id;
  if (typeof id !== 'string') throw new Error(`no request raised: ${JSON.stringify(refused)}`);
  return id;
}

const reads = { [READ]: 'auto' as const };

async function issued(
  rig: ExecutionInstance,
  by: UserRecord,
  labels: readonly string[],
): Promise<IssuedMission> {
  const result = await rig.root.missions.service.issue(by, {
    name: 'Reads staging',
    accounts: [{ account_id: rig.account.id, labels: [...labels] }],
  });
  if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
  return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
}

describe('reach this resource: a yes adds the label the answerer finds it in', () => {
  let rig: ExecutionInstance;
  let ids: Record<string, string>;
  let mission: IssuedMission;
  let bob: UserRecord;

  beforeEach(async () => {
    rig = await executionInstance();
    ids = sortAccount(rig.root.store, rig.account.id, {
      labels: {
        staging: { when: ['identifier app-staging'], rights: reads },
        prod: { when: ['identifier app-prod'], rights: reads },
        scratch: { when: ['identifier scratch'], rights: reads },
      },
    });
    mission = await issued(rig, rig.ada, ['staging']);
    bob = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|bob',
      email: 'bob@example.com',
      displayName: 'Bob',
    });
    await rig.root.store.accountUsers.add(rig.account.id, bob.id);
  });
  afterEach(async () => {
    await rig.close();
  });

  /** The refused read on `scratch`: the id of the request it raised. */
  async function asked(by: IssuedMission = mission): Promise<string> {
    return raisedBy(await rig.call(by, READ_TOOL, ON_SCRATCH));
  }

  const picks = async () =>
    (await rig.root.store.missions.getById(mission.mission.id))!.accounts.map((c) => ({
      account: c.accountId,
      labels: [...c.labelIds].sort(),
    }));
  const versions = () => rig.root.store.missionVersions.list(mission.mission.id);

  it('edge 1: the request cites the type and the ref the call gave, never a label or an account the server read', async () => {
    const refused = await rig.call(mission, READ_TOOL, ON_SCRATCH);
    expect(refused.error?.data).toMatchObject({
      code: 'label-not-in-mission',
      request_id: expect.any(String) as unknown,
      request_url: expect.stringContaining('/r/') as unknown,
    });
    // P852: the refusal names no label, no account, no ref; the request cites what the call gave.
    expect(refused.error?.data).not.toHaveProperty('label');
    expect(refused.error?.data).not.toHaveProperty('account');
    expect(refused.error?.data).not.toHaveProperty('cited_ref');
    expect(await citedBy(rig.root.store, refused)).toEqual({ type: 'space', ref: 'scratch' });
    expect(String(refused.error?.data?.hint)).toContain('A request to reach it was raised');
    const requestId = raisedBy(refused);
    const request = await rig.root.store.requests.getById(requestId);
    expect(request).toMatchObject({
      sort: 'reach-resource',
      labelId: null,
      resourceId: null,
      accountId: null,
      riskId: null,
      reason: null,
    });
  });

  it('edge 1: the same refusal again reuses the open request: one row, the same id', async () => {
    const first = await asked();
    expect(await asked()).toBe(first);
    const rows = (await rig.root.store.requests.listForMission(mission.mission.id)).filter(
      (r) => r.sort === 'reach-resource',
    );
    expect(rows.map((r) => r.id)).toEqual([first]);
  });

  it('edge 1: past the daily cap no request is raised; the refusal says so and carries null', async () => {
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    for (let n = 0; n < DAILY_CAP; n += 1) {
      const raised = await rig.root.store.requests.raise({
        missionId: mission.mission.id,
        sort: 'sort-resource',
        accountId: rig.account.id,
        resourceId: `resource-${n}`,
        expiresAt,
      });
      expect(raised).toMatchObject({ status: 'raised', opened: true });
    }
    const refused = await rig.call(mission, READ_TOOL, ON_SCRATCH);
    expect(refused.error?.data).toMatchObject({
      code: 'label-not-in-mission',
      request_id: null,
      request_url: null,
    });
    expect(refused.error?.data).not.toHaveProperty('label');
    expect(String(refused.error?.data?.hint)).toContain('No request was raised');
    const reach = (await rig.root.store.requests.listForMission(mission.mission.id)).filter(
      (r) => r.sort === 'reach-resource',
    );
    expect(reach).toHaveLength(0);
  });

  it('the agent’s reason is stored on the request, the last one replacing the first, with one audit entry each', async () => {
    const requestId = await asked();
    const id = mission.mission.id;
    const now = new Date().toISOString();
    expect(await rig.root.store.requests.setReason('another-mission', requestId, 'no', now)).toBe(
      null,
    );
    await rig.root.store.requests.setReason(id, requestId, 'The notes say which items.', now);
    const last = await rig.root.store.requests.setReason(id, requestId, 'Second thought.', now);
    expect(last).toMatchObject({ id: requestId, reason: 'Second thought.' });
    const audit = await rig.root.store.audit.list({ act: 'request-reason-added' });
    expect(audit.map((e) => (e.kind === 'admin' ? e.after : null))).toEqual(
      expect.arrayContaining([
        { mission_id: id, replaced: false },
        { mission_id: id, replaced: true },
      ]),
    );
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain('Second thought.');
    const seen = await rig.root.requests.service.view(bob, requestId);
    expect(seen).toMatchObject({ outcome: 'ok', view: { reason: 'Second thought.' } });
    // Past its expiry the request takes no reason, whoever asks: nothing written, no audit line.
    const late = new Date(Date.parse(last!.expiresAt) + 1).toISOString();
    expect(await rig.root.store.requests.setReason(id, requestId, 'Too late.', late)).toBe(null);
    expect(await rig.root.store.audit.list({ act: 'request-reason-added' })).toHaveLength(2);
  });

  it('the refused call is sealed into the request, read by one who answers it', async () => {
    const requestId = await asked();
    const seen = await rig.root.requests.service.view(bob, requestId);
    expect(seen).toMatchObject({
      outcome: 'ok',
      view: { sort: 'reach-resource', call: { tool: READ_TOOL, arguments_erased: false } },
    });
    if (seen.outcome !== 'ok' || seen.view.sort !== 'reach-resource') throw new Error('no view');
    expect(JSON.stringify(seen.view.call.arguments)).toContain('scratch');
    expect(JSON.stringify(seen.view.call.arguments)).toContain('notes');
  });

  it('edge 4: a co-owner’s yes adds exactly the label their account holds it in, a version by the user who answered, an audit entry; the replay passes', async () => {
    const requestId = await asked();
    const before = await versions();
    expect(await rig.root.requests.service.view(bob, requestId)).toMatchObject({
      outcome: 'ok',
      view: {
        finding: {
          kind: 'label',
          account: { id: rig.account.id },
          facts: { placed: { id: ids.scratch } },
        },
        can_grant: true,
      },
    });

    const decided = await rig.root.requests.service.decide(bob, requestId, { resolution: 'grant' });
    expect(decided).toMatchObject({ ok: true, request: { state: 'granted' } });

    expect(await picks()).toEqual([
      { account: rig.account.id, labels: [ids.staging, ids.scratch].sort() },
    ]);
    const after = await versions();
    expect(after).toHaveLength(before.length + 1);
    expect(after[0]).toMatchObject({
      cause: 'permission-request',
      author: { kind: 'person', userId: bob.id },
    });
    const audit = await rig.root.store.audit.list({ act: 'reach-request-granted' });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      user_id: bob.id,
      object: { type: 'request', id: requestId },
      after: { mission_id: mission.mission.id, account_id: rig.account.id, label_id: ids.scratch },
    });

    const calls = rig.depot.calls.length;
    expect((await rig.call(mission, READ_TOOL, ON_SCRATCH)).error).toBeUndefined();
    expect(rig.depot.calls.length).toBe(calls + 1);
  });

  it('edge 4: the account comes back, with that label alone, when the creator dropped it meanwhile', async () => {
    // A second account, so the creator may drop the Depot one (a mission keeps one account).
    const second = await rig.root.store.accounts.create({
      service: DEPOT,
      firstUserId: rig.ada.id,
      displayName: 'Depot second',
      credential: serializeSecret(depotSecret('sk-depot-second-account')),
    });
    await rig.root.store.accounts.syncDiscoveredResources(second.id, [
      { ref: 'beta', displayName: 'beta', serviceLabel: 'staging' },
    ]);
    // Bob answers: a yes is an edit of the mission, given only by a user who reaches it.
    await rig.root.store.accountUsers.add(second.id, bob.id);
    const other = sortAccount(rig.root.store, second.id, {
      labels: { beta: { when: ['identifier beta'], rights: reads } },
    });
    const view = await rig.root.missions.service.editView(rig.ada, mission.mission.id);
    const both = await rig.root.missions.service.edit(rig.ada, mission.mission.id, {
      draft: {
        ...view!.draft,
        accounts: [...view!.draft.accounts, { account_id: second.id, labels: ['beta'] }],
      },
      revision: view!.revision,
    });
    expect(both).toMatchObject({ ok: true });
    const requestId = await asked();
    const now = await rig.root.missions.service.editView(rig.ada, mission.mission.id);
    const dropped = await rig.root.missions.service.edit(rig.ada, mission.mission.id, {
      draft: {
        ...now!.draft,
        accounts: now!.draft.accounts.filter((c) => c.account_id === second.id),
      },
      revision: now!.revision,
    });
    expect(dropped).toMatchObject({ ok: true });

    const decided = await rig.root.requests.service.decide(bob, requestId, { resolution: 'grant' });
    expect(decided).toMatchObject({ ok: true });
    const sorted = (await picks()).sort((a, b) => a.account.localeCompare(b.account));
    expect(sorted).toEqual(
      [
        { account: second.id, labels: [other.beta] },
        { account: rig.account.id, labels: [ids.scratch] },
      ].sort((a, b) => a.account.localeCompare(b.account)),
    );
  });

  it('edge 5: a yes on a mission revoked since the ask is refused, writing nothing', async () => {
    const requestId = await asked();
    expect(await rig.root.missions.service.revoke(rig.ada, mission.mission.id)).toMatchObject({
      ok: true,
    });
    const before = { picks: await picks(), versions: (await versions()).length };
    const decided = await rig.root.requests.service.decide(bob, requestId, {
      resolution: 'grant',
    });
    expect(decided).toMatchObject({
      ok: false,
      reason: 'invalid',
      problem: { code: 'mission-closed' },
    });
    expect({ picks: await picks(), versions: (await versions()).length }).toEqual(before);
    expect(await rig.root.store.audit.list({ act: 'reach-request-granted' })).toHaveLength(0);
  });

  it('edge 4: a yes the creator’s own edit could not make is refused, and writes nothing', async () => {
    const requestId = await asked();
    // The account's credential expired: the creator's edit could not add a label of it
    // (`account-unavailable`), so neither does a user's yes.
    rig.root.store.db
      .prepare("UPDATE accounts SET status = 'expired' WHERE id = ?")
      .run(rig.account.id);
    const before = { picks: await picks(), versions: (await versions()).length };

    const decided = await rig.root.requests.service.decide(bob, requestId, { resolution: 'grant' });
    expect(decided).toMatchObject({
      ok: false,
      reason: 'invalid',
      problem: { code: 'edit-refused' },
    });
    expect({ picks: await picks(), versions: (await versions()).length }).toEqual(before);
    expect((await rig.root.store.requests.getById(requestId))?.state).toBe('open');
  });

  it('edge 4: a mission edited between the judgement and the write: the yes is refused, “answer again”, nothing written', async () => {
    const requestId = await asked();
    // The creator renames the mission right after the yes was judged, before it is written.
    const missions = rig.root.missions.service;
    const judge = missions.judgeLabelGrant.bind(missions);
    missions.judgeLabelGrant = async (...args) => {
      const judged = await judge(...args);
      const view = await missions.editView(rig.ada, mission.mission.id);
      const renamed = await missions.edit(rig.ada, mission.mission.id, {
        draft: { ...view!.draft, name: 'Renamed meanwhile' },
        revision: view!.revision,
      });
      expect(renamed).toMatchObject({ ok: true });
      return judged;
    };
    const before = { picks: await picks(), versions: (await versions()).length };

    const decided = await rig.root.requests.service.decide(bob, requestId, { resolution: 'grant' });
    expect(decided).toMatchObject({
      ok: false,
      reason: 'invalid',
      problem: {
        code: 'edit-refused',
        message: expect.stringContaining('answer again') as unknown,
      },
    });
    // The one version since is the creator's rename: the yes wrote nothing.
    const after = await versions();
    expect(await picks()).toEqual(before.picks);
    expect(after).toHaveLength(before.versions + 1);
    expect(after[0]).toMatchObject({ cause: 'edit', author: { userId: rig.ada.id } });
    expect((await rig.root.store.requests.getById(requestId))?.state).toBe('open');
    expect(await rig.root.store.audit.list({ act: 'reach-request-granted' })).toHaveLength(0);
  });

  it('edge 5: a refusal changes nothing in the mission; the call stays refused', async () => {
    const requestId = await asked();
    const before = { picks: await picks(), versions: (await versions()).length };

    const decided = await rig.root.requests.service.decide(bob, requestId, {
      resolution: 'refuse',
    });
    expect(decided).toMatchObject({ ok: true, request: { state: 'refused' } });
    expect({ picks: await picks(), versions: (await versions()).length }).toEqual(before);
    expect(await rig.root.store.audit.list({ act: 'reach-request-granted' })).toHaveLength(0);
    const again = await rig.call(mission, READ_TOOL, ON_SCRATCH);
    expect(again.error?.data?.code).toBe('label-not-in-mission');
  });

  it('edge 6: the users of the mission’s accounts of the service answer, bell off or on, and its creator: never someone who uses none of them', async () => {
    const carol = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|carol',
      email: 'carol@example.com',
      displayName: 'Carol',
    });
    const dave = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|dave',
      email: 'dave@example.com',
      displayName: 'Dave',
    });
    await rig.root.store.accountUsers.add(rig.account.id, carol.id);
    // Carol's mission; only Bob is rung, and Carol (its creator) still answers.
    const hers = await issued(rig, carol, ['staging']);
    for (const who of [rig.ada, carol]) {
      await rig.root.authority.bells.setBell(who, rig.account, who.id, false);
    }
    expect(await rig.root.authority.bells.rungOf(rig.account)).toEqual([bob.id]);
    const requestId = await asked(hers);
    const before = (await rig.root.store.missions.getById(hers.mission.id))!.accounts;

    expect(
      await rig.root.requests.service.decide(dave, requestId, { resolution: 'grant' }),
    ).toEqual({ ok: false, reason: 'forbidden' });
    expect((await rig.root.store.missions.getById(hers.mission.id))!.accounts).toEqual(before);
    expect((await rig.root.store.requests.getById(requestId))?.state).toBe('open');
    expect(
      await rig.root.requests.service.decide(carol, requestId, { resolution: 'grant' }),
    ).toMatchObject({ ok: true, request: { state: 'granted' } });
  });
  it('edge 6: the mission’s creator answers even once no user of its accounts: may refuse, cannot add a label', async () => {
    const carol = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|carol',
      email: 'carol@example.com',
      displayName: 'Carol',
    });
    await rig.root.store.accountUsers.add(rig.account.id, carol.id);
    const hers = await issued(rig, carol, ['staging']);
    const requestId = await asked(hers);
    expect(await rig.root.store.accountUsers.remove(rig.account.id, carol.id)).toBe('removed');
    expect(await rig.root.requests.service.view(carol, requestId)).toMatchObject({
      outcome: 'ok',
      view: { sort: 'reach-resource', finding: { kind: 'not-found' }, can_grant: false },
    });
    expect(
      await rig.root.requests.service.decide(carol, requestId, { resolution: 'refuse' }),
    ).toMatchObject({ ok: true, request: { state: 'refused' } });
  });
});

describe('reach this resource: the instance’s own resources (edge 3)', () => {
  const SELF = 'app-prod';
  let rig: ExecutionInstance;

  beforeEach(async () => {
    rig = await executionInstance({ env: { VAUBAAN_SELF_RESOURCES: `depot:${SELF}` } });
    sortAccount(rig.root.store, rig.account.id, {
      labels: {
        staging: { when: ['identifier app-staging'], rights: reads },
        prod: { when: [`identifier ${SELF}`], rights: reads },
      },
    });
  });
  afterEach(async () => {
    await rig.close();
  });

  it('edge 3: refused like any resource the mission does not reach; its request reads “cannot be granted” and takes only a refusal', async () => {
    const mission = await issued(rig, rig.ada, ['staging']);
    const before = rig.depot.calls.length;
    const elsewhere = await rig.call(mission, READ_TOOL, { space: 'scratch', item: 'x' });

    const refused = await rig.call(mission, READ_TOOL, { space: SELF, item: 'x' });
    expect(refused.error?.data?.code).toBe('label-not-in-mission');
    expect(refused.error?.data?.label).toBeUndefined();
    // Nothing tells the agent it is the instance's: the same refusal as one in Unsorted.
    const shape = (body: RpcBody) =>
      JSON.stringify(body.error).split(String(body.error?.data?.request_id)).join('<request>');
    expect(shape(refused)).toBe(shape(elsewhere));
    expect(rig.depot.calls.length).toBe(before);
    const id = raisedBy(refused);
    expect(await rig.root.requests.service.view(rig.ada, id)).toMatchObject({
      outcome: 'ok',
      view: { finding: { kind: 'instance' }, can_grant: false },
    });
    expect(
      await rig.root.requests.service.decide(rig.ada, id, { resolution: 'grant' }),
    ).toMatchObject({ ok: false, reason: 'invalid', problem: { code: 'nothing-to-grant' } });
    expect(
      await rig.root.requests.service.decide(rig.ada, id, { resolution: 'refuse' }),
    ).toMatchObject({ ok: true, request: { state: 'refused' } });
  });
});

describe('reach this resource across a master-key rotation', () => {
  it('re-seals the refused call on the request: the user reads it, the replay runs', async () => {
    const rotation = await keyRotation();
    const rig = await executionInstance({ deps: rotation.deps });
    try {
      sortAccount(rig.root.store, rig.account.id, {
        labels: {
          staging: { when: ['identifier app-staging'], rights: reads },
          scratch: { when: ['identifier scratch'], rights: reads },
        },
      });
      const mission = await issued(rig, rig.ada, ['staging']);
      const requestId = raisedBy(await rig.call(mission, READ_TOOL, ON_SCRATCH));
      // Sealed on the request under the old key, rotated before the user reads it.
      await rotation.rotate(rig.root.store);
      expect(await rig.root.requests.service.view(rig.ada, requestId)).toMatchObject({
        outcome: 'ok',
        view: { sort: 'reach-resource', call: { arguments: ON_SCRATCH, arguments_erased: false } },
      });
      expect(
        await rig.root.requests.service.decide(rig.ada, requestId, { resolution: 'grant' }),
      ).toMatchObject({ ok: true, request: { state: 'granted' } });
      expect((await rig.call(mission, READ_TOOL, ON_SCRATCH)).error).toBeUndefined();
    } finally {
      await rig.close();
    }
  });
});
