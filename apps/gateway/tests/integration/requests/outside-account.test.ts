/**
 * A label of an account the mission does not hold (spec §3.3 bis: "asked for by calling on its
 * resource, and adding it brings its account"; §3.4 "Add this label … Its account joins the
 * mission with it"). A call citing a resource none of the mission's accounts knows reads the
 * accounts of the tool's own service outside the mission; when exactly one holds it in a label
 * of its users, the refusal raises "add this label" for that label, on that account. Its edges:
 *
 *   1. raised    with its URL, on that account, ringing that account's lit bells only;
 *                reused on replay; within the daily cap shared with the other sorts;
 *   2. nothing   another service's account, the instance's own resource, a resource in
 *                Unsorted there, two accounts holding it: nothing is raised and the answer is
 *                the one the call got before, byte for byte;
 *   3. who       any user of that account reads it; one who does not reach the mission (a user
 *                of each of its accounts) cannot say yes (the server refuses it, the page says
 *                why) but may refuse it;
 *   4. yes       by a user who reaches the mission and uses that account: label and account
 *                join the mission, as their edit; the replay passes; a user of the mission
 *                without the new account no longer reaches it.
 *
 * The Depot rig: "Depot main" (Ada, Bob) labels app-staging `staging`, which the mission picks;
 * "Depot far" (Carol, Ada) labels `far` `far-label`; its `loose` is in Unsorted.
 */
import { NOT_REACHED } from '@vaubaan/gateway-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DAILY_CAP } from '../../../src/server/store/repositories/request-raise';
import type { AccountRecord, UserRecord } from '../../../src/server/store/types';
import { fakePlugin } from '../../support/compose/testing';
import type { IssuedMission, RpcBody } from '../../support/execution/testing';
import { raisedBy, requestRig, type RequestRig } from '../../support/requests/rig';
import { sortAccount } from '../../support/store/labels';

const READ_TOOL = 'depot__read_item';
const ON_FAR = { space: 'far', item: 'notes' };
const reads = { 'depot.read': 'auto' as const };
const NOT_IN_MISSION = 'label-not-in-mission';

/** What the agent receives, its JSON-RPC id aside. */
const answerOf = (body: RpcBody) => JSON.stringify({ error: body.error, result: body.result });

describe('a label of an account the mission does not hold, asked for by calling on its resource', () => {
  let r: RequestRig;
  let carol: UserRecord;
  let mission: IssuedMission;

  beforeEach(async () => {
    r = await requestRig();
    sortAccount(r.rig.root.store, r.rig.account.id, {
      labels: { staging: { when: ['identifier app-staging'], rights: reads } },
    });
    mission = await r.issued(['staging']);
    carol = await r.user('carol');
  });
  afterEach(async () => {
    await r.rig.close();
  });

  /** "Depot far", of Carol and Ada, labelling `far` and `near` each in a label of their own. */
  async function farAccount(refs: readonly string[] = ['far', 'near', 'loose']) {
    const far = await r.account({ name: 'Depot far', users: [carol, r.rig.ada], refs });
    const ids = sortAccount(r.rig.root.store, far.id, {
      labels: {
        'far-label': { when: ['identifier far'], rights: reads },
        'near-label': { when: ['identifier near'], rights: reads },
      },
    });
    return { far, ids };
  }
  const read = (args: Record<string, unknown> = ON_FAR) => r.rig.call(mission, READ_TOOL, args);

  it('edge 1: raised on the account that holds it, with its URL; its lit bells ring, not the mission’s', async () => {
    const { far, ids } = await farAccount();
    await r.addressOf(carol, 'carol');
    await r.addressOf(r.bob, 'bob');
    r.web.sent.length = 0;
    const refused = await read();
    expect(refused.error?.data).toMatchObject({
      code: NOT_IN_MISSION,
      request_id: expect.any(String) as unknown,
      request_url: expect.stringContaining('/r/') as unknown,
    });
    // Nothing of the account outside the mission reaches the agent: neither its name nor its id,
    // nor the label; the request's page names them to the person.
    const data = JSON.stringify(refused.error?.data);
    expect(refused.error?.data).not.toHaveProperty('account');
    expect(refused.error?.data).not.toHaveProperty('label');
    // Nor the ref (P852, option B): the request carries it.
    expect(refused.error?.data).not.toHaveProperty('cited_ref');
    for (const secret of [far.id, 'Depot far', 'far-label', ids['far-label']!]) {
      expect(data).not.toContain(secret);
    }
    const hint = String(refused.error?.data?.hint);
    expect(hint.startsWith(NOT_REACHED)).toBe(true);
    expect(hint).not.toContain("'far'");
    expect(hint).toContain('and the account with it');
    const id = raisedBy(refused, NOT_IN_MISSION);
    expect(await r.rig.root.store.requests.getById(id)).toMatchObject({
      sort: 'add-label',
      accountId: far.id,
      labelId: ids['far-label'],
      tool: READ_TOOL,
    });
    await r.rig.root.notifications.idle();
    const opened = r.web.sent.filter((s) => s.json.kind === 'request-opened');
    expect(opened.map((s) => s.url)).toEqual(['https://hooks.example.com/carol']);
    // The same call again reuses it, and tells nobody twice.
    expect(raisedBy(await read(), NOT_IN_MISSION)).toBe(id);
    await r.rig.root.notifications.idle();
    expect(r.web.sent.filter((s) => s.json.kind === 'request-opened')).toHaveLength(1);
  });

  it('edge 1: within the daily cap the three sorts share: the 10th is raised, the 11th is not', async () => {
    const { far } = await farAccount();
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    for (let n = 0; n < DAILY_CAP - 1; n += 1) {
      await r.rig.root.store.requests.raise({
        missionId: mission.mission.id,
        accountId: r.rig.account.id,
        expiresAt,
        sort: 'sort-resource',
        resourceId: `resource-${n}`,
      });
    }
    expect(typeof raisedBy(await read(), NOT_IN_MISSION)).toBe('string');
    const capped = await read({ space: 'near', item: 'x' });
    expect(capped.error?.data).toMatchObject({
      code: NOT_IN_MISSION,
      request_id: null,
      request_url: null,
    });
    expect(JSON.stringify(capped.error?.data)).not.toContain(far.id);
    expect(capped.error?.data).not.toHaveProperty('label');
    expect(String(capped.error?.data?.hint)).toContain('No request was raised');
  });

  describe('edge 2: nothing raised, and the answer is the one the call got before', () => {
    it('a resource of another service’s account', async () => {
      const before = answerOf(await read());
      const acme = await r.account({
        name: 'Acme',
        users: [r.rig.ada],
        refs: ['far'],
        service: 'acme',
      });
      sortAccount(r.rig.root.store, acme.id, {
        labels: { 'far-label': { when: ['identifier far'] } },
      });
      expect(answerOf(await read())).toBe(before);
      expect(await r.rig.root.store.requests.listForMission(mission.mission.id)).toEqual([]);
    });

    it('a resource in Unsorted on that account', async () => {
      const before = answerOf(await read({ space: 'loose', item: 'x' }));
      await farAccount();
      expect(answerOf(await read({ space: 'loose', item: 'x' }))).toBe(before);
      expect(await r.rig.root.store.requests.listForMission(mission.mission.id)).toEqual([]);
    });

    it('two accounts of the service holding it', async () => {
      const before = answerOf(await read());
      await farAccount();
      const twin = await r.account({ name: 'Depot twin', users: [carol], refs: ['far'] });
      sortAccount(r.rig.root.store, twin.id, {
        labels: { twin: { when: ['identifier far'], rights: reads } },
      });
      expect(answerOf(await read())).toBe(before);
      expect(await r.rig.root.store.requests.listForMission(mission.mission.id)).toEqual([]);
    });

    it('a call that the mission serves is never read against another account', async () => {
      await farAccount(['far', 'app-staging']);
      const body = await read({ space: 'app-staging', item: 'x' });
      expect(body.error).toBeUndefined();
      expect(await r.rig.root.store.requests.listForMission(mission.mission.id)).toEqual([]);
    });
  });

  it('edge 3: a user of that account who does not reach the mission reads it, cannot say yes, may refuse', async () => {
    await farAccount();
    const id = raisedBy(await read(), NOT_IN_MISSION);
    const seen = await r.rig.root.requests.service.view(carol, id);
    expect(seen).toMatchObject({
      outcome: 'ok',
      view: { sort: 'add-label', account_joins: true, can_grant: false },
    });
    expect(
      await r.rig.root.requests.service.decide(carol, id, { resolution: 'grant' }),
    ).toMatchObject({ ok: false, reason: 'invalid', problem: { code: 'cannot-reach-mission' } });
    expect((await r.rig.root.store.requests.getById(id))?.state).toBe('open');
    // Bob reaches the mission but is no user of "Depot far": the request is not his to read.
    expect(await r.rig.root.requests.service.view(r.bob, id)).toEqual({ outcome: 'forbidden' });
    expect(
      await r.rig.root.requests.service.decide(carol, id, { resolution: 'refuse' }),
    ).toMatchObject({ ok: true, request: { state: 'refused' } });
    const after = await r.rig.root.store.missions.getById(mission.mission.id);
    expect(after?.accounts.map((a) => a.accountId)).toEqual([r.rig.account.id]);
  });

  it('edge 4: a yes by a user who reaches the mission brings label and account; the replay passes; Bob no longer reaches it', async () => {
    const { far, ids } = await farAccount();
    const id = raisedBy(await read(), NOT_IN_MISSION);
    expect(await r.rig.root.requests.service.view(r.rig.ada, id)).toMatchObject({
      outcome: 'ok',
      view: { can_grant: true, account_joins: true },
    });
    expect(await r.rig.root.missions.service.access(r.bob, mission.mission.id)).not.toBeNull();
    expect(
      await r.rig.root.requests.service.decide(r.rig.ada, id, { resolution: 'grant' }),
    ).toMatchObject({ ok: true, request: { state: 'granted' } });
    const after = await r.rig.root.store.missions.getById(mission.mission.id);
    expect(after?.accounts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: far.id, labelIds: [ids['far-label']] }),
      ]),
    );
    const [granted] = await r.rig.root.store.audit.list({ act: 'label-request-granted' });
    expect(granted).toMatchObject({ user_id: r.rig.ada.id, after: { account_id: far.id } });

    const calls = r.rig.depot.calls.length;
    expect((await read()).error).toBeUndefined();
    expect(r.rig.depot.calls.length).toBe(calls + 1);
    expect(r.rig.depot.calls.at(-1)?.args).toMatchObject({ space: 'far' });
    // Bob is a user of "Depot main" only: the mission is out of his reach now.
    expect(await r.rig.root.missions.service.access(r.bob, mission.mission.id)).toBeNull();
  });
});

describe('a label of an account the mission does not hold: never the instance’s own resource', () => {
  let r: RequestRig | undefined;
  afterEach(async () => {
    await r?.rig.close();
    r = undefined;
  });

  it('the call reads as before and raises nothing', async () => {
    r = await requestRig({ env: { VAUBAAN_SELF_RESOURCES: 'depot:far' } });
    sortAccount(r.rig.root.store, r.rig.account.id, {
      labels: { staging: { when: ['identifier app-staging'], rights: reads } },
    });
    const mission = await r.issued(['staging']);
    const before = answerOf(await r.rig.call(mission, READ_TOOL, ON_FAR));
    const carol = await r.user('carol');
    const far: AccountRecord = await r.account({
      name: 'Depot far',
      users: [carol],
      refs: ['far'],
    });
    sortAccount(r.rig.root.store, far.id, {
      labels: { 'far-label': { when: ['identifier far'], rights: reads } },
    });
    expect(answerOf(await r.rig.call(mission, READ_TOOL, ON_FAR))).toBe(before);
    expect(await r.rig.root.store.requests.listForMission(mission.mission.id)).toEqual([]);
  });
});

describe('a label of an account the mission does not hold: a mission with no account of the service', () => {
  it('a call on a resource of the one account holding it raises "add this label" there', async () => {
    const r = await requestRig({ plugins: [fakePlugin()] });
    try {
      const acme = await r.account({
        name: 'Acme',
        users: [r.rig.ada],
        refs: ['far', 'other'],
        service: 'acme',
      });
      sortAccount(r.rig.root.store, r.rig.account.id, {
        labels: { staging: { when: ['identifier app-staging'], rights: reads } },
      });
      const ids = sortAccount(r.rig.root.store, acme.id, {
        labels: { 'far-label': { when: ['identifier far'] } },
      });
      const mission = await r.issued(['staging']);
      const refused = await r.rig.call(mission, 'acme__list_things', { space: 'far' });
      expect(refused.error?.data).toMatchObject({ code: NOT_IN_MISSION });
      expect(refused.error?.data).not.toHaveProperty('cited_ref');
      expect(JSON.stringify(refused.error?.data)).not.toContain(acme.id);
      expect(refused.error?.data).not.toHaveProperty('label');
      const request = await r.rig.root.store.requests.getById(raisedBy(refused, NOT_IN_MISSION));
      expect(request).toMatchObject({ accountId: acme.id, labelId: ids['far-label'] });
    } finally {
      await r.rig.close();
    }
  });
});
