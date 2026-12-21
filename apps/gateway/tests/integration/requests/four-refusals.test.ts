/**
 * The four refusals (risk model §8; spec §4.1, §3.3 bis–3.6): a call is checked over every part
 * in this order, and the first condition that fails answers it, raising its one request, whose
 * id and URL the refusal carries with the page that explains the code:
 *
 *   label-not-in-mission  the mission does not reach the resource  "reach this resource"
 *                         (in a label it does not hold, in Unsorted, elsewhere, or nowhere)
 *   action-not-granted    the label does not grant the action      "grant this action"
 *   limit-reached         the label's limit is used up             "reset the counter"
 *   approval-required     the label asks a yes first               "approve this call"
 *
 * Each request rings the lit bells of the account (of the mission's accounts of the service and
 * its creator, for "reach this resource"). No answer carries a field or a code of the words these
 * replaced, nor `resource-unsorted`, which is no longer answered (P852, option B).
 *
 * The Depot rig: `staging` (app-staging) grants one read a day and a purge asked first,
 * `prod` (app-prod) grants reads; no rule sorts `scratch`, which is in Unsorted. The mission
 * picks `staging`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TEST_PUBLIC_URL, type IssuedMission, type RpcBody } from '../../support/execution/testing';
import { citedBy, requestRig, type RequestRig } from '../../support/requests/rig';
import { sortAccount } from '../../support/store/labels';

const DOC = 'https://vaubaan.com/docs/reference/refusals';
/** Spelled in parts: the retired words appear in no source but the history's. */
const RETIRED = [
  ['claim', 'url'],
  ['approval', 'url'],
  ['risk', 'not', 'accepted'],
  ['budget', 'exhausted'],
  ['resource', 'not', 'in', 'mission'],
  ['resource', 'unsorted'],
].map((parts, i) => parts.join(i < 2 ? '_' : '-'));

describe('the four refusals: one condition each, one request each', () => {
  let r: RequestRig;
  let mission: IssuedMission;
  const bodies: RpcBody[] = [];

  beforeEach(async () => {
    r = await requestRig();
    sortAccount(r.rig.root.store, r.rig.account.id, {
      labels: {
        staging: {
          when: ['identifier app-staging'],
          rights: {
            'depot.read': { gate: 'auto', quota: 1 },
            'depot.purge': 'approval',
          },
        },
        prod: { when: ['identifier app-prod'], rights: { 'depot.read': 'auto' } },
      },
    });
    mission = await r.issued(['staging']);
    await r.addressOf(r.rig.ada, 'ada');
    await r.addressOf(r.bob, 'bob');
    r.web.sent.length = 0;
    bodies.length = 0;
  });
  afterEach(async () => {
    // The wire: no answer of any test carries a retired field or code.
    for (const body of bodies) {
      const wire = JSON.stringify(body);
      for (const word of RETIRED) expect(wire).not.toContain(word);
    }
    await r.rig.close();
  });

  const call = async (tool: string, args: Record<string, unknown>) => {
    const body = await r.rig.call(mission, tool, args);
    bodies.push(body);
    return body;
  };

  /** The refusal's code, request and doc link; the request's sort; the bells it rang. */
  async function expectRaised(body: RpcBody, code: string, sort: string): Promise<void> {
    const data = body.error?.data ?? {};
    expect(data).toMatchObject({
      code,
      request_id: expect.any(String) as unknown,
      request_url: expect.stringContaining('/r/') as unknown,
      doc_url: `${DOC}#${code}`,
    });
    const id = String(data.request_id);
    expect(data.request_url).toBe(`${TEST_PUBLIC_URL}/r/${id}`);
    expect(await r.rig.root.store.requests.getById(id)).toMatchObject({ sort });
    await r.rig.root.notifications.idle();
    const opened = r.web.sent.filter((s) => s.json.kind === 'request-opened');
    expect(opened.map((s) => s.url).sort()).toEqual([
      'https://hooks.example.com/ada',
      'https://hooks.example.com/bob',
    ]);
    for (const sent of opened) expect(sent.json.request).toMatchObject({ id, sort });
  }

  it('1. a resource in Unsorted: label-not-in-mission, "reach this resource"', async () => {
    const body = await call('depot__read_item', { space: 'scratch' });
    await expectRaised(body, 'label-not-in-mission', 'reach-resource');
    expect(await citedBy(r.rig.root.store, body)).toMatchObject({ ref: 'scratch' });
  });

  it('1. a resource in a label the mission does not hold: label-not-in-mission, "reach this resource"', async () => {
    const body = await call('depot__read_item', { space: 'app-prod' });
    await expectRaised(body, 'label-not-in-mission', 'reach-resource');
    // P852: the refusal names no label; the request cites what the call gave.
    expect(body.error?.data).not.toHaveProperty('label');
    expect(await citedBy(r.rig.root.store, body)).toMatchObject({ ref: 'app-prod' });
  });

  it('2. an action the label does not grant: action-not-granted, "grant this action"', async () => {
    const body = await call('depot__write_item', { space: 'app-staging' });
    await expectRaised(body, 'action-not-granted', 'grant-action');
  });

  it('3. the label\'s limit used up: limit-reached, "reset the counter"', async () => {
    expect((await call('depot__read_item', { space: 'app-staging' })).error).toBeUndefined();
    r.web.sent.length = 0;
    const body = await call('depot__read_item', { space: 'app-staging' });
    await expectRaised(body, 'limit-reached', 'reset-counter');
  });

  it('4. an action the label asks first: approval-required, "approve this call"', async () => {
    const body = await call('depot__purge', { space: 'app-staging' });
    await expectRaised(body, 'approval-required', 'approve-call');
  });

  it('the first condition that fails answers: a write in Unsorted or in prod is label-not-in-mission, before the action is read', async () => {
    const unsorted = await call('depot__write_item', { space: 'scratch' });
    expect(unsorted.error?.data?.code).toBe('label-not-in-mission');
    const outside = await call('depot__write_item', { space: 'app-prod' });
    expect(outside.error?.data?.code).toBe('label-not-in-mission');
    const raised = await r.rig.root.store.requests.listForMission(mission.mission.id);
    expect(raised.map((q) => [q.sort, q.cited?.ref]).sort()).toEqual([
      ['reach-resource', 'app-prod'],
      ['reach-resource', 'scratch'],
    ]);
    expect(r.rig.depot.calls).toEqual([]);
  });
});
