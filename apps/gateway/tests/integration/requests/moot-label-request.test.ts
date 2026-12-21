/**
 * A request for one more label made moot (spec §3.2: "Requests the edit makes moot are closed
 * with that reason"). Since P852 (option B) "add this label" is raised only for an account's
 * root, on a call naming no resource; a call naming a resource raises "reach this resource",
 * which no edit closes (Refacto, 2026-12-21, option A: its answerer then reads "already reached",
 * and a yes writes nothing). An open "add this label" whose label the mission holds after an edit of
 * the mission (a restore included) is closed `refused`, resolution `moot`, with a mission log
 * event saying so: nobody answered it, nothing is granted, nobody is rung again. A yes reaching
 * an "add this label" whose label is already in the mission writes nothing and closes it the
 * same way, again and again. The agent reads it as "no longer needed: replay the call".
 *
 *   a. edit     an edit or a restore putting the label in closes the open request as moot;
 *   b. yes      a yes on a label already in the mission writes no edit and no version;
 *               a user who is not a user of the account closes nothing (spec §3.6);
 *   c. reach    an edit giving the mission the label of a resource a "reach this resource"
 *               cites leaves it open; a yes then finds it reached and writes nothing.
 *
 * The Depot rig: Ada's account (Ada, Bob), sorted into `staging` (app-staging), `prod`
 * (app-prod) and `scratch` (scratch), each accepting reads, and its root accepting the
 * profile read of `depot__whoami`, a call naming no space. The mission picks `staging`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { IssuedMission, RpcBody } from '../../support/execution/testing';
import { raisedBy, requestRig, type RequestRig } from '../../support/requests/rig';
import { sortAccount } from '../../support/store/labels';

const READ_TOOL = 'depot__read_item';
const ON_SCRATCH = { space: 'scratch', item: 'notes' };
const ON_PROD = { space: 'app-prod', item: 'notes' };
const ON_STAGING = { space: 'app-staging', item: 'notes' };
const ON_ROOT = 'depot__whoami';
const ROOT = '*root';
const reads = { 'depot.read': 'auto' as const };
const NOT_IN_MISSION = 'label-not-in-mission';

/** The JSON body a tool answered with. */
function bodyOf(answer: RpcBody): Record<string, unknown> {
  const content = answer.result?.content as { text: string }[] | undefined;
  return JSON.parse(content?.[0]?.text ?? '{}') as Record<string, unknown>;
}

describe('a request for a label the mission already holds is closed as moot, never answered', () => {
  let r: RequestRig;
  let ids: Record<string, string>;
  let mission: IssuedMission;

  beforeEach(async () => {
    r = await requestRig();
    ids = sortAccount(r.rig.root.store, r.rig.account.id, {
      labels: {
        staging: { when: ['identifier app-staging'], rights: reads },
        prod: { when: ['identifier app-prod'], rights: reads },
        scratch: { when: ['identifier scratch'], rights: reads },
      },
      account: { 'depot.profile': 'auto' },
    });
    mission = await r.issued(['staging']);
    // An allowed call: the mission log is born, so events have somewhere to be.
    expect((await r.rig.call(mission, READ_TOOL, ON_STAGING)).error).toBeUndefined();
    await r.addressOf(r.rig.ada, 'ada');
    await r.addressOf(r.bob, 'bob');
  });
  afterEach(async () => {
    await r.rig.close();
  });

  const service = () => r.rig.root.missions.service;
  const request = async (id: string) => (await r.rig.root.store.requests.getById(id))!;
  const versions = () => r.rig.root.store.missionVersions.list(mission.mission.id);
  const picks = async () =>
    (await r.rig.root.store.missions.getById(mission.mission.id))!.accounts.map((c) =>
      [...c.labelIds].sort(),
    );
  const mootEvents = async () => {
    const log = await r.rig.root.store.missionLogs.getByMission(mission.mission.id);
    const events = log ? await r.rig.root.store.missionLogs.listEvents(log.id) : [];
    return events.filter(
      (e) => e.kind === 'request' && (e.details as { reason?: string }).reason === 'moot',
    );
  };
  /** What the generic addresses received about requests since the last reset. */
  const told = async () => {
    await r.rig.root.notifications.idle();
    return r.web.sent
      .map((s) => s.json.kind)
      .filter((kind) => kind === 'request-opened' || kind === 'request-answered');
  };
  /** Forgets what was sent so far, once every delivery under way has landed. */
  const forget = async () => {
    await r.rig.root.notifications.idle();
    r.web.sent.length = 0;
  };
  async function editTo(labels: readonly string[]) {
    const view = await service().editView(r.rig.ada, mission.mission.id);
    const edited = await service().edit(r.rig.ada, mission.mission.id, {
      draft: { ...view!.draft, accounts: [{ account_id: r.rig.account.id, labels: [...labels] }] },
      revision: view!.revision,
    });
    if (!edited.ok) throw new Error(`edit refused: ${JSON.stringify(edited)}`);
    return edited;
  }
  const rootId = () =>
    r.rig.root.store.accountSorting
      .sortingOf(r.rig.account.id)
      .labels.find((l) => l.builtin === 'root')!.id;
  async function expectClosedAsMoot(id: string) {
    expect(await request(id)).toMatchObject({ state: 'refused', decision: { resolution: 'moot' } });
    expect(await r.rig.root.store.audit.list({ act: 'label-request-granted' })).toHaveLength(0);
    expect(await mootEvents()).toEqual([
      expect.objectContaining({
        details: { request_id: id, request_sort: 'add-label', state: 'refused', reason: 'moot' },
      }),
    ]);
    // The agent reads it as no longer needed, and retries.
    const status = bodyOf(await r.rig.call(mission, 'vaubaan__request', { request: id }));
    expect(status).toMatchObject({ state: 'refused' });
    expect(String(status.hint)).toContain('the mission already holds this label');
    expect(String(status.hint)).toContain('Replay the call');
    expect((await r.rig.call(mission, ON_ROOT, {})).error).toBeUndefined();
  }

  it('a: an edit and a restore putting the label back close the open request: refused, moot, no grant, no second bell', async () => {
    // Version 2 holds the root; version 3 drops it again.
    await editTo(['staging', ROOT]);
    await editTo(['staging']);
    await forget();
    const id = raisedBy(await r.rig.call(mission, ON_ROOT, {}), NOT_IN_MISSION);
    expect(await request(id)).toMatchObject({ sort: 'add-label', labelId: rootId() });
    expect(await told()).toEqual(['request-opened', 'request-opened']);
    await forget();
    const before = (await versions()).length;

    const restored = await service().restore(r.rig.ada, mission.mission.id, 2);
    expect(restored).toMatchObject({ ok: true, restored_from: 2 });

    expect(await picks()).toEqual([[ids.staging, rootId()].sort()]);
    const after = await versions();
    expect(after).toHaveLength(before + 1);
    expect(after[0]).toMatchObject({ cause: 'rollback' });
    expect(after.some((v) => v.cause === 'permission-request')).toBe(false);
    const audit = await r.rig.root.store.audit.list({ act: 'mission-changed' });
    const restoring = audit.find(
      (e) => e.kind === 'admin' && (e.after as { restored_from?: number }).restored_from === 2,
    );
    expect(restoring).toMatchObject({ after: { requests_closed: [id] } });
    expect(await told()).toEqual([]);
    await expectClosedAsMoot(id);
  });

  it('a: a plain edit adding the label closes it the same way; a request to reach another resource stays open', async () => {
    const id = raisedBy(await r.rig.call(mission, ON_ROOT, {}), NOT_IN_MISSION);
    const other = raisedBy(await r.rig.call(mission, READ_TOOL, ON_PROD), NOT_IN_MISSION);
    expect(await request(other)).toMatchObject({ sort: 'reach-resource' });
    await forget();

    const edited = await editTo(['staging', ROOT]);
    expect(edited.requests_closed).toEqual([id]);
    expect((await request(other)).state).toBe('open');
    expect(await told()).toEqual([]);
    await expectClosedAsMoot(id);

    // Control: an answer by a user is still told to the other users rung.
    await r.rig.root.requests.service.decide(r.bob, other, { resolution: 'refuse' });
    expect(await told()).toEqual(['request-answered']);
  });

  it('b: a yes on a label already in the mission writes no edit and no version, closes it as moot, again and again', async () => {
    const id = raisedBy(await r.rig.call(mission, ON_ROOT, {}), NOT_IN_MISSION);
    // The label reaches the mission without the edit closing the request (a write the edit
    // path never makes, standing in for a yes racing an edit).
    r.rig.root.store.db
      .prepare('INSERT INTO mission_labels (mission_id, account_id, label_id) VALUES (?, ?, ?)')
      .run(mission.mission.id, r.rig.account.id, rootId());
    await forget();
    const before = { picks: await picks(), versions: (await versions()).length };

    // Not a user of the account: reads a sentence, closes nothing, moot or not (spec §3.6).
    expect(await r.rig.root.requests.service.view(r.dave, id)).toEqual({ outcome: 'forbidden' });
    expect(await r.rig.root.requests.service.decide(r.dave, id, { resolution: 'grant' })).toEqual({
      ok: false,
      reason: 'forbidden',
    });
    expect(await request(id)).toMatchObject({ state: 'open' });

    const decided = await r.rig.root.requests.service.decide(r.bob, id, { resolution: 'grant' });
    expect(decided).toMatchObject({
      ok: true,
      request: { state: 'refused', decision: { resolution: 'moot' } },
    });
    expect({ picks: await picks(), versions: (await versions()).length }).toEqual(before);
    expect(await told()).toEqual([]);
    // A second yes: the same outcome, nothing written.
    expect(await r.rig.root.requests.service.decide(r.bob, id, { resolution: 'grant' })).toEqual(
      decided,
    );
    expect({ picks: await picks(), versions: (await versions()).length }).toEqual(before);
    await expectClosedAsMoot(id);
  });

  it('c: an edit giving the mission the label a "reach this resource" finds never closes it; a yes then finds it reached and writes nothing', async () => {
    const id = raisedBy(await r.rig.call(mission, READ_TOOL, ON_SCRATCH), NOT_IN_MISSION);
    expect(await request(id)).toMatchObject({ sort: 'reach-resource', state: 'open' });
    await forget();

    const edited = await editTo(['staging', 'scratch']);
    expect(edited.requests_closed).toEqual([]);
    expect(await request(id)).toMatchObject({ state: 'open' });
    expect(await mootEvents()).toEqual([]);
    expect(await told()).toEqual([]);

    expect(await r.rig.root.requests.service.view(r.bob, id)).toMatchObject({
      outcome: 'ok',
      view: { sort: 'reach-resource', finding: { kind: 'reached' }, can_grant: true },
    });
    const before = { picks: await picks(), versions: (await versions()).length };
    expect(
      await r.rig.root.requests.service.decide(r.bob, id, { resolution: 'grant' }),
    ).toMatchObject({ ok: true, request: { state: 'granted' } });
    expect({ picks: await picks(), versions: (await versions()).length }).toEqual(before);
    expect(await r.rig.root.store.audit.list({ act: 'account-sorting-changed' })).toHaveLength(0);
    expect((await r.rig.call(mission, READ_TOOL, ON_SCRATCH)).error).toBeUndefined();
  });
});
