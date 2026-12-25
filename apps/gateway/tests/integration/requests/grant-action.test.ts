/**
 * One more action (spec §3.3 bis, §3.4, §3.6). A call refused `action-not-granted` because an
 * action it needs is not in the rights of a label the mission holds raises a "grant this action"
 * request, whose id and URL the refusal carries; a user of the account gives the label the
 * right, with the limit, period and ask they set. Its edges:
 *
 *   1. raised    the label and action are the server's reading of the refused part; the same
 *                refusal reuses the open request; the daily cap is shared with "sort this
 *                resource" and "add this label" (the 10th raised, the 11th not);
 *   2. bells     the account's lit bells ring, the muted ones do not;
 *   3. who       a user who is not a user of the account reads nothing and cannot answer;
 *   4. yes       the label gains the right as set, audited under the user who answered; the
 *                replay passes, and so does another mission holding the label;
 *   5. no        a refusal changes nothing;
 *   6. self      the instance's own resources raise nothing.
 *
 * The Depot rig: `staging` (app-staging) and `prod` (app-prod) accept reads only; the mission
 * picks `staging`; `depot__write_item` on app-staging needs `depot.write` on `staging` (SDK 6:
 * an action id names no environment; the label holding the space carries the right).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DAILY_CAP } from '../../../src/server/store/repositories/request-raise';
import type { IssuedMission } from '../../support/execution/testing';
import { raisedBy, requestRig, type RequestRig } from '../../support/requests/rig';
import { sortAccount } from '../../support/store/labels';

const WRITE_TOOL = 'depot__write_item';
const WRITE = 'depot.write';
const ON_STAGING = { space: 'app-staging' };
const reads = { 'depot.read': 'auto' as const };
const RIGHT = { resolution: 'grant', quota: '3', period_seconds: '3600', gate: 'auto' };

describe('one more action: a user of the account grants the label the missing action', () => {
  let r: RequestRig;
  let ids: Record<'staging' | 'prod', string>;
  let mission: IssuedMission;

  beforeEach(async () => {
    r = await requestRig();
    ids = sortAccount(r.rig.root.store, r.rig.account.id, {
      labels: {
        staging: { when: ['identifier app-staging'], rights: reads },
        prod: { when: ['identifier app-prod'], rights: reads },
      },
    });
    mission = await r.issued(['staging']);
  });
  afterEach(async () => {
    await r.rig.close();
  });

  const write = (by: IssuedMission = mission) => r.rig.call(by, WRITE_TOOL, ON_STAGING);
  const asked = async (by: IssuedMission = mission) =>
    raisedBy(await write(by), 'action-not-granted');
  const rightsOfStaging = () =>
    r.rig.root.store.accountSorting
      .sortingOf(r.rig.account.id)
      .rights.filter((right) => right.labelId === ids.staging)
      .map(({ riskId, quota, periodSeconds, gate }) => ({ riskId, quota, periodSeconds, gate }));

  it('edge 1: the refusal raises it, naming the label and the action read off the refused part', async () => {
    const before = r.rig.depot.calls.length;
    const refused = await write();
    expect(refused.error?.data).toMatchObject({
      code: 'action-not-granted',
      missing_risks: [WRITE],
      label: 'staging',
      request_id: expect.any(String) as unknown,
      request_url: expect.stringContaining('/r/') as unknown,
    });
    const hint = String(refused.error?.data?.hint);
    expect(hint).toContain('A request to grant that action to the label was raised');
    expect(hint).toContain(String(refused.error?.data?.request_url));
    expect(hint).toContain('`vaubaan__request`');
    expect(r.rig.depot.calls.length).toBe(before);
    const request = await r.rig.root.store.requests.getById(
      raisedBy(refused, 'action-not-granted'),
    );
    expect(request).toMatchObject({
      sort: 'grant-action',
      accountId: r.rig.account.id,
      labelId: ids.staging,
      riskId: WRITE,
      lines: [{ holdingId: ids.staging, riskId: WRITE }],
      tool: WRITE_TOOL,
    });
  });

  it('edge 1: the same refusal again reuses the open request', async () => {
    const first = await asked();
    expect(await asked()).toBe(first);
    const rows = await r.rig.root.store.requests.listForMission(mission.mission.id);
    expect(rows.map((row) => row.id)).toEqual([first]);
  });

  it('edge 1: the cap is shared with the other two sorts: the 10th is raised, the 11th is not', async () => {
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    for (let n = 0; n < DAILY_CAP - 1; n += 1) {
      const raised = await r.rig.root.store.requests.raise({
        missionId: mission.mission.id,
        accountId: r.rig.account.id,
        expiresAt,
        resourceId: `resource-${n}`,
        // One "add this label" (keyed by its label), the others "sort this resource".
        ...(n === 0 ? { sort: 'add-label', labelId: ids.prod } : { sort: 'sort-resource' }),
      });
      expect(raised).toMatchObject({ status: 'raised', opened: true });
    }
    // The 10th: raised.
    expect(typeof (await asked())).toBe('string');
    // The 11th, another action on the same label: none raised, and the refusal says so.
    const capped = await r.rig.call(mission, 'depot__purge', ON_STAGING);
    expect(capped.error?.data).toMatchObject({
      code: 'action-not-granted',
      request_id: null,
      request_url: null,
      label: 'staging',
    });
    expect(String(capped.error?.data?.hint)).toContain('No request was raised');
    const grants = (await r.rig.root.store.requests.listForMission(mission.mission.id)).filter(
      (row) => row.sort === 'grant-action',
    );
    expect(grants).toHaveLength(1);
  });

  it('edge 2: it rings the lit bells of the account, never a muted one', async () => {
    await r.addressOf(r.rig.ada, 'ada');
    await r.addressOf(r.bob, 'bob');
    await r.rig.root.authority.bells.setBell(r.rig.ada, r.rig.account, r.rig.ada.id, false);
    r.web.sent.length = 0;
    const id = await asked();
    await r.rig.root.notifications.idle();
    const opened = r.web.sent.filter((s) => s.json.kind === 'request-opened');
    expect(opened.map((s) => s.url)).toEqual(['https://hooks.example.com/bob']);
    expect(opened[0]?.json.request).toMatchObject({ id, sort: 'grant-action' });
    // Found open again: nobody is told twice.
    await asked();
    await r.rig.root.notifications.idle();
    expect(r.web.sent.filter((s) => s.json.kind === 'request-opened')).toHaveLength(1);
  });

  it('edge 3: a user who is not a user of the account reads nothing of it and cannot answer', async () => {
    const id = await asked();
    expect(await r.rig.root.requests.service.view(r.dave, id)).toEqual({ outcome: 'forbidden' });
    expect(await r.rig.root.requests.service.decide(r.dave, id, RIGHT)).toEqual({
      ok: false,
      reason: 'forbidden',
    });
    expect(rightsOfStaging()).toEqual([
      { riskId: 'depot.read', quota: 1000, periodSeconds: 86_400, gate: 'auto' },
    ]);
    expect((await r.rig.root.store.requests.getById(id))?.state).toBe('open');
  });

  it('edge 4: the page shows the label, the action and the label’s other missions', async () => {
    const other = await r.issued(['staging'], r.rig.ada, 'Second on staging');
    const id = await asked();
    const seen = await r.rig.root.requests.service.view(r.bob, id);
    if (seen.outcome !== 'ok' || seen.view.sort !== 'grant-action') throw new Error('no view');
    expect(seen.view).toMatchObject({
      account: { id: r.rig.account.id, name: 'Depot main' },
      lines: [
        {
          action: { risk_id: WRITE },
          facts: {
            label: { id: ids.staging, name: 'staging', root: false },
            other_missions: [{ id: other.mission.id, name: 'Second on staging' }],
            right_now: null,
          },
        },
      ],
    });
  });

  it('edge 4: a yes gives the label the right as set, audited under who answered; the replay passes, and another mission holding the label gains it', async () => {
    const other = await r.issued(['staging'], r.rig.ada, 'Second on staging');
    const id = await asked();
    expect(await r.rig.root.requests.service.decide(r.bob, id, RIGHT)).toMatchObject({
      ok: true,
      request: { state: 'granted' },
    });
    expect(rightsOfStaging()).toEqual(
      expect.arrayContaining([{ riskId: WRITE, quota: 3, periodSeconds: 3600, gate: 'auto' }]),
    );
    const [granted] = await r.rig.root.store.audit.list({ act: 'action-request-granted' });
    expect(granted).toMatchObject({
      user_id: r.bob.id,
      object: { type: 'request', id },
      after: {
        mission_id: mission.mission.id,
        label_id: ids.staging,
        risk_id: WRITE,
        lines: [
          { label_id: ids.staging, risk_id: WRITE, quota: 3, period_seconds: 3600, gate: 'auto' },
        ],
      },
    });
    // The edit of the label is audited as a user's save on the rules page would be.
    const [edit] = await r.rig.root.store.audit.list({ act: 'account-sorting-changed' });
    expect(edit).toMatchObject({ user_id: r.bob.id });

    const calls = r.rig.depot.calls.length;
    expect((await write()).error).toBeUndefined();
    expect((await write(other)).error).toBeUndefined();
    expect(r.rig.depot.calls.length).toBe(calls + 2);
    // The first answer settles it.
    expect(await r.rig.root.requests.service.decide(r.rig.ada, id, RIGHT)).toMatchObject({
      ok: false,
      reason: 'not-open',
    });
  });

  it('edge 4: a yes that asks first: the replay is then refused approval-required', async () => {
    const id = await asked();
    await r.rig.root.requests.service.decide(r.bob, id, { ...RIGHT, gate: 'approval' });
    expect((await write()).error?.data?.code).toBe('approval-required');
  });

  it('edge 4: a right that is no right is refused, nothing written', async () => {
    const id = await asked();
    for (const bad of [
      { ...RIGHT, quota: '0' },
      { ...RIGHT, period_seconds: '12' },
      { ...RIGHT, gate: 'sometimes' },
    ]) {
      expect(await r.rig.root.requests.service.decide(r.bob, id, bad)).toMatchObject({
        ok: false,
        reason: 'invalid',
        problem: { code: 'invalid-right' },
      });
    }
    expect(rightsOfStaging()).toHaveLength(1);
    expect((await r.rig.root.store.requests.getById(id))?.state).toBe('open');
  });

  it('edge 5: a no changes nothing; the call stays refused', async () => {
    const id = await asked();
    expect(
      await r.rig.root.requests.service.decide(r.bob, id, { resolution: 'refuse' }),
    ).toMatchObject({ ok: true, request: { state: 'refused' } });
    expect(rightsOfStaging()).toHaveLength(1);
    expect(await r.rig.root.store.audit.list({ act: 'account-sorting-changed' })).toHaveLength(0);
    expect((await write()).error?.data?.code).toBe('action-not-granted');
  });
});

describe('one more action: never for the instance’s own resources (edge 6)', () => {
  it('a call on one of them never asks for an action: it is refused as a resource the mission does not reach (P852)', async () => {
    const r = await requestRig({ env: { VAUBAAN_SELF_RESOURCES: 'depot:app-prod' } });
    try {
      sortAccount(r.rig.root.store, r.rig.account.id, {
        labels: {
          staging: { when: ['identifier app-staging'], rights: reads },
          prod: { when: ['identifier app-prod'], rights: reads },
        },
      });
      const mission = await r.issued(['staging']);
      const refused = await r.rig.call(mission, WRITE_TOOL, { space: 'app-prod' });
      expect(refused.error?.data?.code).toBe('label-not-in-mission');
      const raised = await r.rig.root.store.requests.listForMission(mission.mission.id);
      expect(raised.map((q) => q.sort)).toEqual(['reach-resource']);
      expect(raised.some((q) => q.sort === 'grant-action')).toBe(false);
    } finally {
      await r.rig.close();
    }
  });
});
