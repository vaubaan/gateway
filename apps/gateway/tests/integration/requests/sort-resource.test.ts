/**
 * Sort this resource (spec §3.1 "Unsorted", §3.3 bis, §3.4, §3.6). A call refused
 * `resource-unsorted` because its resource is in the account's Unsorted label raises a
 * "sort this resource" request, whose id and URL the refusal carries; a user of the account
 * picks a label of its type and an exact rule puts it there. Its edges:
 *
 *   1. raised    the resource is the server's reading of the refused part; the same refusal
 *                reuses the open request; the daily cap is shared with "add this label" and
 *                "grant this action" (the 10th raised, the 11th not);
 *   2. bells     the account's lit bells ring, the muted ones do not;
 *   3. who       a user who is not a user of the account reads nothing and cannot answer;
 *   4. yes       an exact rule at the top of the rules, audited under the user who answered;
 *                the replay passes when the label is the mission's, and is refused raising "add
 *                this label" when it is not; a resource a rule's ask held is released by it;
 *   5. no        a refusal changes nothing;
 *   6. self      the instance's own resources raise nothing.
 *
 * The Depot rig: `staging` (app-staging) and `prod` (app-prod) accept reads; no rule sorts
 * `scratch` nor `notes`, which are in Unsorted; the mission picks `staging`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadMigrations } from '../../../src/server/store/migrate';
import { DAILY_CAP } from '../../../src/server/store/repositories/request-raise';
import { DEFAULT_SPACES, type IssuedMission } from '../../support/execution/testing';
import { raisedBy, requestRig, type RequestRig } from '../../support/requests/rig';
import { sortAccount } from '../../support/store/labels';

const READ_TOOL = 'depot__read_item';
const ON_SCRATCH = { space: 'scratch', item: 'notes' };
const reads = { 'depot.read': 'auto' as const };
const SPACES = [...DEFAULT_SPACES, { ref: 'notes', env: 'staging' }];
const UNSORTED = 'resource-unsorted';
const NOT_IN_MISSION = 'label-not-in-mission';
/** The table of migration 0065 that 0078 converts and drops. */
const HOLDS_0065 = `CREATE TABLE resource_holds (
  resource_id TEXT NOT NULL PRIMARY KEY REFERENCES account_resources (id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  label_id TEXT NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
  rule_sentence TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('never', 'asked', 'refused')),
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by_user_id TEXT REFERENCES users (id)
) STRICT;
CREATE INDEX resource_holds_account ON resource_holds (account_id, state);`;

describe('sort this resource: a user of the account puts a resource of Unsorted in a label', () => {
  let r: RequestRig;
  let ids: Record<'staging' | 'prod', string>;
  let mission: IssuedMission;
  let scratch: string;

  beforeEach(async () => {
    r = await requestRig({ spaces: SPACES });
    ids = sortAccount(r.rig.root.store, r.rig.account.id, {
      labels: {
        staging: { when: ['identifier app-staging'], rights: reads },
        prod: { when: ['identifier app-prod'], rights: reads },
      },
    });
    mission = await r.issued(['staging']);
    scratch = r.rig.resources.find((resource) => resource.ref === 'scratch')!.id;
  });
  afterEach(async () => {
    await r.rig.close();
  });

  const read = (args: Record<string, unknown> = ON_SCRATCH) => r.rig.call(mission, READ_TOOL, args);
  const asked = async () => raisedBy(await read(), UNSORTED);
  const rules = () => r.rig.root.store.accountSorting.sortingOf(r.rig.account.id).rules;
  const yes = (labelId: string) => ({ resolution: 'grant', label_id: labelId });

  it('edge 1: the refusal raises it, naming the resource read off the refused part', async () => {
    const before = r.rig.depot.calls.length;
    const refused = await read();
    expect(refused.error?.data).toMatchObject({
      code: UNSORTED,
      request_id: expect.any(String) as unknown,
      request_url: expect.stringContaining('/r/') as unknown,
    });
    expect(refused.error?.data?.label).toBeUndefined();
    const hint = String(refused.error?.data?.hint);
    expect(hint).toContain("Resource 'scratch' of account 'Depot main' is in Unsorted");
    expect(hint).toContain('A request to sort it was raised');
    expect(hint).toContain('`vaubaan__request`');
    expect(r.rig.depot.calls.length).toBe(before);
    const request = await r.rig.root.store.requests.getById(raisedBy(refused, UNSORTED));
    expect(request).toMatchObject({
      sort: 'sort-resource',
      accountId: r.rig.account.id,
      resourceId: scratch,
      labelId: null,
      riskId: null,
      tool: READ_TOOL,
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
    const base = { missionId: mission.mission.id, accountId: r.rig.account.id, expiresAt };
    await r.rig.root.store.requests.raise({ ...base, sort: 'add-label', labelId: ids.prod });
    await r.rig.root.store.requests.raise({
      ...base,
      sort: 'grant-action',
      riskId: 'depot[staging].write',
      lines: [{ holdingId: ids.staging, riskId: 'depot[staging].write' }],
    });
    for (let n = 0; n < DAILY_CAP - 3; n += 1) {
      const raised = await r.rig.root.store.requests.raise({
        ...base,
        sort: 'sort-resource',
        resourceId: `resource-${n}`,
      });
      expect(raised).toMatchObject({ status: 'raised', opened: true });
    }
    expect(typeof (await asked())).toBe('string');
    const capped = await read({ space: 'notes', item: 'x' });
    expect(capped.error?.data).toMatchObject({
      code: UNSORTED,
      request_id: null,
      request_url: null,
    });
    expect(String(capped.error?.data?.hint)).toContain('No request was raised');
    const sorts = (await r.rig.root.store.requests.listForMission(mission.mission.id)).filter(
      (row) =>
        row.sort === 'sort-resource' &&
        row.resourceId !== null &&
        !row.resourceId.startsWith('resource-'),
    );
    expect(sorts.map((row) => row.resourceId)).toEqual([scratch]);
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
    expect(opened[0]?.json.request).toMatchObject({ id, sort: 'sort-resource' });
  });

  it('edge 3: a user who is not a user of the account reads nothing of it and cannot answer', async () => {
    const id = await asked();
    const before = rules();
    expect(await r.rig.root.requests.service.view(r.dave, id)).toEqual({ outcome: 'forbidden' });
    expect(await r.rig.root.requests.service.decide(r.dave, id, yes(ids.staging))).toEqual({
      ok: false,
      reason: 'forbidden',
    });
    expect(rules()).toEqual(before);
    expect((await r.rig.root.store.requests.getById(id))?.state).toBe('open');
  });

  it('edge 4: the page shows the resource and the account’s labels of its type, never Unsorted or root', async () => {
    const id = await asked();
    const seen = await r.rig.root.requests.service.view(r.bob, id);
    if (seen.outcome !== 'ok' || seen.view.sort !== 'sort-resource') throw new Error('no view');
    expect(seen.view).toMatchObject({
      account: { id: r.rig.account.id, name: 'Depot main' },
      request: { resource: { id: scratch, name: 'scratch' } },
      facts: {
        resource: { id: scratch, ref: 'scratch', name: 'scratch', type: 'space' },
        placed: null,
        rules_href: `/accounts/${r.rig.account.id}/labels`,
        undecided: null,
      },
      in_mission: false,
    });
    const names = seen.view.facts?.labels.map((label) => label.name);
    expect(names).toEqual(expect.arrayContaining(['prod', 'staging']));
    expect(names?.some((name) => name.startsWith('*'))).toBe(false);
  });

  it('edge 4: a yes into a label of the mission writes an exact rule on top, audited; the replay passes', async () => {
    const id = await asked();
    const before = rules().length;
    expect(await r.rig.root.requests.service.decide(r.bob, id, yes(ids.staging))).toMatchObject({
      ok: true,
      request: { state: 'granted' },
    });
    const [first, ...rest] = rules();
    expect(first).toMatchObject({
      labelId: ids.staging,
      conditions: [{ field: 'name', glob: 'scratch', negated: false }],
    });
    expect(rest).toHaveLength(before);
    const [granted] = await r.rig.root.store.audit.list({ act: 'sort-request-granted' });
    expect(granted).toMatchObject({
      user_id: r.bob.id,
      object: { type: 'request', id },
      after: { mission_id: mission.mission.id, resource_id: scratch, label_id: ids.staging },
    });
    const calls = r.rig.depot.calls.length;
    expect((await read()).error).toBeUndefined();
    expect(r.rig.depot.calls.length).toBe(calls + 1);
    const seen = await r.rig.root.requests.service.view(r.bob, id);
    expect(seen).toMatchObject({
      outcome: 'ok',
      view: { facts: { placed: { id: ids.staging } }, in_mission: true },
    });
  });

  it('edge 4: a yes into a label the mission does not hold: the replay is refused, raising "add this label"', async () => {
    const id = await asked();
    await r.rig.root.requests.service.decide(r.bob, id, yes(ids.prod));
    const seen = await r.rig.root.requests.service.view(r.bob, id);
    expect(seen).toMatchObject({
      outcome: 'ok',
      view: { facts: { placed: { id: ids.prod, name: 'prod' } }, in_mission: false },
    });
    const replay = await read();
    expect(replay.error?.data).toMatchObject({ code: NOT_IN_MISSION });
    expect(replay.error?.data).not.toHaveProperty('label');
    const raised = await r.rig.root.store.requests.getById(raisedBy(replay, NOT_IN_MISSION));
    expect(raised).toMatchObject({ sort: 'add-label', labelId: ids.prod });
  });

  it('edge 4: a label that is not one of the account’s of that type is refused, nothing written', async () => {
    const id = await asked();
    const before = rules();
    const unsorted = r.rig.root.store.accountSorting.sortingOf(r.rig.account.id).unsorted[0]!.id;
    for (const labelId of [unsorted, 'no-such-label']) {
      expect(await r.rig.root.requests.service.decide(r.bob, id, yes(labelId))).toMatchObject({
        ok: false,
        reason: 'invalid',
        problem: { code: 'invalid-label' },
      });
    }
    expect(rules()).toEqual(before);
    expect((await r.rig.root.store.requests.getById(id))?.state).toBe('open');
  });

  it('edge 4: a resource held out of the mission’s label before migration 0078 raises it after it; the yes places it', async () => {
    // Before 0078: the staging rule also matches scratch, and a rule's ask held it out.
    const { db } = r.rig.root.store;
    const staging = rules().find((rule) => rule.labelId === ids.staging)!;
    db.prepare(
      `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated)
       VALUES (?, 2, 'identifier', 'scratch', 0)`,
    ).run(staging.id);
    db.exec(`ALTER TABLE label_rules ADD COLUMN future TEXT NOT NULL DEFAULT 'auto'`);
    db.exec(HOLDS_0065);
    db.prepare(
      `INSERT INTO resource_holds (resource_id, account_id, label_id, rule_sentence, state, created_at)
       VALUES (?, ?, ?, 'spaces matching app-staging or scratch → staging', 'asked', ?)`,
    ).run(scratch, r.rig.account.id, ids.staging, new Date().toISOString());
    db.exec(loadMigrations().find((m) => m.version === 78)!.sql);

    // After it: an exact rule into Unsorted comes first, so the call is refused and asks.
    expect(rules()[0]).toMatchObject({
      labelId: null,
      level: 'space',
      conditions: [{ field: 'name', glob: 'scratch', negated: false }],
    });
    const id = await asked();
    expect(await r.rig.root.store.requests.getById(id)).toMatchObject({
      sort: 'sort-resource',
      resourceId: scratch,
    });
    await r.rig.root.requests.service.decide(r.bob, id, yes(ids.staging));
    expect(rules()[0]).toMatchObject({ labelId: ids.staging });
    expect((await read()).error).toBeUndefined();
  });

  it('edge 5: a no changes nothing; the call stays refused', async () => {
    const id = await asked();
    const before = rules();
    expect(
      await r.rig.root.requests.service.decide(r.bob, id, { resolution: 'refuse' }),
    ).toMatchObject({ ok: true, request: { state: 'refused' } });
    expect(rules()).toEqual(before);
    expect(await r.rig.root.store.audit.list({ act: 'account-sorting-changed' })).toHaveLength(0);
    expect((await read()).error?.data?.code).toBe(UNSORTED);
  });
});

describe('sort this resource: never the instance’s own resources (edge 6)', () => {
  it('one of them in no rule raises nothing: its own sentence comes first', async () => {
    const r = await requestRig({ env: { VAUBAAN_SELF_RESOURCES: 'depot:scratch' } });
    try {
      sortAccount(r.rig.root.store, r.rig.account.id, {
        labels: { staging: { when: ['identifier app-staging'], rights: reads } },
      });
      const mission = await r.issued(['staging']);
      const refused = await r.rig.call(mission, READ_TOOL, ON_SCRATCH);
      expect(refused.error?.data?.code).toBe('call-declined');
      expect(refused.error?.data?.request_id).toBeUndefined();
      expect(String(refused.error?.data?.reason)).toContain('hosts this gateway itself');
      expect(await r.rig.root.store.requests.listForMission(mission.mission.id)).toEqual([]);
    } finally {
      await r.rig.close();
    }
  });
});
