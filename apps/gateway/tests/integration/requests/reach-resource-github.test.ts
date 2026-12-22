/**
 * Reach this resource on an SDK 6 plugin, the real GitHub one (ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it; P852, option B). Through
 * the real execution door, a mocked upstream (never GitHub). The agent's answer tells nothing of
 * where a resource it does not reach is, nor whether it exists; the person who answers finds it
 * on their own accounts only.
 *
 *   identity   in a label the mission does not hold, in Unsorted, on an account the mission
 *              does not hold, listed by no account: the same refusal byte for byte, the same
 *              request, the same status and final answer to `vaubaan__request`;
 *   who        the users of the mission's accounts of the service and its creator answer; a
 *              user of the account holding it, outside the mission, does not;
 *   screen     read on the reader's own accounts: a user who does not see the account holding
 *              it reads exactly the screen of a resource that does not exist;
 *   yes        found on an account the mission does not hold, by one who uses it and reaches
 *              the mission: its label and the account join;
 *   no account a mission holding no account of the service: the same answer for an existing
 *              and a nonexistent resource, and nothing asked;
 *   root       a call naming no resource raises "add this label" for the root; a call naming a
 *              resource never does, even without the root;
 *   accounts   with two accounts of the service, an unnamed account is never named back;
 *   search     the account the agent named alone; else the reader's accounts the mission holds
 *              first, whatever their order; several others: each offered, none picked, and the
 *              yes touches the one picked, read anew: a forged account is refused.
 *
 * Two accounts of acme/app: "acme-org" (Ada, Bob) lists main (`prod`), feat/x (`dev`) and loose
 * (Unsorted); "acme-far" (Ada, Carol) lists far (`far-label`). The mission picks `dev` of
 * acme-org; Dave uses neither.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AccountRecord, UserRecord } from '../../../src/server/store/types';
import { branchRef, createGithubAccount } from '../../support/accounts/github';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { raisedBy, refusalShape } from '../../support/requests/rig';
import { sortAccount } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const REPO = 'acme/app';
const READ = 'github__get_file_contents';
const NOT_IN_MISSION = 'label-not-in-mission';
/**
 * A branch label's read (risk model §4.7: a label offers its type's actions);
 * `github.read-repository`, the root's, was never effective on these branch labels.
 */
const reads = { 'github.read-code': 'auto' } as const;

/** The four places of a branch the mission does not reach. */
const PLACES = {
  'in a label the mission does not hold': 'main',
  'in Unsorted': 'loose',
  'on an account the mission does not hold': 'far',
  'listed by no account': 'nope',
} as const;

const readOn = (branch: string) => ({ owner: 'acme', repo: 'app', path: 'README.md', ref: branch });

/** What the agent reads, the id of the request it names and its own expiry time masked. */
function masked(body: RpcBody, id: string): string {
  return JSON.stringify({ error: body.error, result: body.result })
    .split(id)
    .join('<request>')
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>');
}

describe('reach this resource on GitHub (SDK 6)', () => {
  let rig: ExecutionInstance;
  let org: AccountRecord;
  let far: AccountRecord;
  let farIds: Record<string, string>;
  let bob: UserRecord;
  let carol: UserRecord;
  let dave: UserRecord;
  let mission: IssuedMission;

  const user = (name: string) =>
    rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: `idp|${name}`,
      email: `${name}@example.com`,
      displayName: name,
    });

  async function issue(accounts: { account_id: string; labels: string[] }[], by = rig.ada) {
    const issued = await rig.root.missions.service.issue(by, { name: 'Build features', accounts });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  }

  beforeEach(async () => {
    rig = await executionInstance({
      plugins: [githubPlugin],
      deps: { serviceFetch: mockFetch([]) },
    });
    [bob, carol, dave] = [await user('bob'), await user('carol'), await user('dave')];
    org = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: 'acme-org',
      token: PAT,
      repository: REPO,
      branches: ['main', 'feat/x', 'loose'],
    });
    await rig.root.store.accountUsers.add(org.id, bob.id);
    sortAccount(rig.root.store, org.id, {
      labels: {
        prod: { when: ['name main'], rights: reads },
        dev: { when: ['name feat/*'], rights: reads },
      },
    });
    far = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: 'acme-far',
      token: PAT,
      repository: REPO,
      branches: ['far'],
    });
    await rig.root.store.accountUsers.add(far.id, carol.id);
    farIds = sortAccount(rig.root.store, far.id, {
      labels: { 'far-label': { when: ['name far'], rights: reads } },
    });
    mission = await issue([{ account_id: org.id, labels: ['dev'] }]);
  });
  afterEach(async () => {
    await rig.close();
  });

  const read = (branch: string, by: IssuedMission = mission) => rig.call(by, READ, readOn(branch));

  it('identity: the four places give the same refusal byte for byte, each raising "reach this resource" citing what the call gave', async () => {
    const shapes = new Set<string>();
    for (const branch of Object.values(PLACES)) {
      const refused = await read(branch);
      expect(refused.error?.data?.code).toBe(NOT_IN_MISSION);
      shapes.add(refusalShape(refused));
      expect(
        await rig.root.store.requests.getById(raisedBy(refused, NOT_IN_MISSION)),
      ).toMatchObject({
        sort: 'reach-resource',
        cited: { type: 'branch', ref: branchRef(REPO, branch) },
        accountId: null,
        labelId: null,
        resourceId: null,
      });
    }
    expect(shapes.size).toBe(1);
    const raised = await rig.root.store.requests.listForMission(mission.mission.id);
    expect(raised).toHaveLength(4);
  });

  it('identity: the same call replayed raises nothing new; pending, then refused, reads the same in the four places', async () => {
    const pending = new Set<string>();
    const refused = new Set<string>();
    const replayed = new Set<string>();
    for (const branch of Object.values(PLACES)) {
      const id = raisedBy(await read(branch), NOT_IN_MISSION);
      expect(raisedBy(await read(branch), NOT_IN_MISSION)).toBe(id);
      pending.add(masked(await rig.call(mission, 'vaubaan__request', { request: id }), id));
      expect(
        await rig.root.requests.service.decide(rig.ada, id, { resolution: 'refuse' }),
      ).toMatchObject({ ok: true, request: { state: 'refused' } });
      refused.add(masked(await rig.call(mission, 'vaubaan__request', { request: id }), id));
      const again = await read(branch);
      replayed.add(refusalShape(again));
    }
    expect(pending.size).toBe(1);
    expect([...pending][0]).toContain('"state\\":\\"pending\\"');
    expect([...pending][0]).not.toContain('usual_answer');
    expect([...pending][0]).not.toContain('far');
    expect(refused.size).toBe(1);
    expect([...refused][0]).toContain('"state\\":\\"refused\\"');
    expect(replayed.size).toBe(1);
  });

  it('who: the users of the mission’s accounts of the service and its creator answer; a user of the account holding it outside the mission does not', async () => {
    const id = raisedBy(await read('far'), NOT_IN_MISSION);
    for (const reader of [rig.ada, bob]) {
      expect((await rig.root.requests.service.view(reader, id)).outcome).toBe('ok');
    }
    for (const outsider of [carol, dave]) {
      expect(await rig.root.requests.service.view(outsider, id)).toEqual({ outcome: 'forbidden' });
      expect(
        await rig.root.requests.service.decide(outsider, id, { resolution: 'refuse' }),
      ).toEqual({ ok: false, reason: 'forbidden' });
    }
  });

  it('screen: a user who does not see the account holding it reads exactly the screen of a resource that does not exist', async () => {
    const onFar = raisedBy(await read('far'), NOT_IN_MISSION);
    const nowhere = raisedBy(await read('nope'), NOT_IN_MISSION);
    const screen = async (id: string) => {
      const seen = await rig.root.requests.service.view(bob, id);
      if (seen.outcome !== 'ok' || seen.view.sort !== 'reach-resource') throw new Error('no view');
      const { finding, accounts, can_grant, mission: of, asker, reason } = seen.view;
      return { finding, accounts, can_grant, mission: of, asker, reason };
    };
    const bobOnFar = await screen(onFar);
    expect(bobOnFar).toMatchObject({ finding: { kind: 'not-found' }, can_grant: false });
    expect(bobOnFar.accounts).toEqual([{ id: org.id, name: 'acme-org' }]);
    expect(await screen(nowhere)).toEqual(bobOnFar);
    expect(JSON.stringify(bobOnFar)).not.toContain('acme-far');
    expect(
      await rig.root.requests.service.decide(bob, onFar, { resolution: 'grant' }),
    ).toMatchObject({ ok: false, reason: 'invalid', problem: { code: 'nothing-to-grant' } });
  });

  it('yes: found on an account the mission does not hold by one who uses it and reaches the mission, its label and the account join; Bob no longer reaches it', async () => {
    const id = raisedBy(await read('far'), NOT_IN_MISSION);
    expect(await rig.root.requests.service.view(rig.ada, id)).toMatchObject({
      outcome: 'ok',
      view: {
        finding: {
          kind: 'label',
          account: { id: far.id, name: 'acme-far' },
          facts: { placed: { id: farIds['far-label'] } },
        },
        can_grant: true,
      },
    });
    expect(await rig.root.missions.service.access(bob, mission.mission.id)).not.toBeNull();
    expect(
      await rig.root.requests.service.decide(rig.ada, id, { resolution: 'grant' }),
    ).toMatchObject({ ok: true, request: { state: 'granted' } });
    const after = await rig.root.store.missions.getById(mission.mission.id);
    expect(after?.accounts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: far.id, labelIds: [farIds['far-label']] }),
      ]),
    );
    const [granted] = await rig.root.store.audit.list({ act: 'reach-request-granted' });
    expect(granted).toMatchObject({
      user_id: rig.ada.id,
      after: { mission_id: mission.mission.id, account_id: far.id },
    });
    expect(await rig.root.missions.service.access(bob, mission.mission.id)).toBeNull();
  });

  it('root: a call naming no resource raises "add this label" for the root; a call naming a resource never does, even without the root', async () => {
    const whole = await rig.call(mission, 'github__list_branches', { owner: 'acme', repo: 'app' });
    expect(whole.error?.data?.code).toBe(NOT_IN_MISSION);
    const root = rig.root.store.accountSorting
      .sortingOf(org.id)
      .labels.find((l) => l.builtin === 'root');
    expect(await rig.root.store.requests.getById(raisedBy(whole, NOT_IN_MISSION))).toMatchObject({
      sort: 'add-label',
      accountId: org.id,
      labelId: root?.id,
    });
    const named = await read('nope');
    expect(await rig.root.store.requests.getById(raisedBy(named, NOT_IN_MISSION))).toMatchObject({
      sort: 'reach-resource',
      labelId: null,
    });
    const sorts = (await rig.root.store.requests.listForMission(mission.mission.id)).map(
      (q) => q.sort,
    );
    expect(sorts.sort()).toEqual(['add-label', 'reach-resource']);
  });

  it('accounts: with two accounts of the service, a refusal names no account the agent did not name, and one it named', async () => {
    const both = await issue([
      { account_id: org.id, labels: ['dev'] },
      { account_id: far.id, labels: ['far-label'] },
    ]);
    const unnamed = await read('nope', both);
    expect(unnamed.error?.data?.code).toBe(NOT_IN_MISSION);
    expect(unnamed.error?.data).not.toHaveProperty('account');
    const named = await rig.call(both, READ, { ...readOn('nope'), vaubaan_account: 'acme-org' });
    expect(named.error?.data).toMatchObject({
      code: NOT_IN_MISSION,
      account: { id: org.id, name: 'acme-org' },
    });
    expect(String(named.error?.data?.hint)).toContain("On account 'acme-org', the");
    expect(await rig.root.store.requests.getById(raisedBy(named, NOT_IN_MISSION))).toMatchObject({
      sort: 'reach-resource',
      accountId: org.id,
    });
    // Naming nothing of either account: the gateway never picks one.
    const ambiguous = await rig.call(both, 'github__list_branches', { owner: 'acme', repo: 'app' });
    expect(ambiguous.error?.data?.code).toBe('account-ambiguous');
  });

  /** A GitHub account of acme/app Ada uses, created now, listing `branches`. */
  async function adaAccount(name: string, branches: string[], labels: Record<string, string>) {
    const account = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: name,
      token: PAT,
      repository: REPO,
      branches,
    });
    const ids = sortAccount(rig.root.store, account.id, {
      labels: Object.fromEntries(
        Object.entries(labels).map(([label, when]) => [label, { when: [when], rights: reads }]),
      ),
    });
    return { account, ids };
  }

  async function reachView(reader: UserRecord, id: string) {
    const seen = await rig.root.requests.service.view(reader, id);
    if (seen.outcome !== 'ok' || seen.view.sort !== 'reach-resource') throw new Error('no view');
    return seen.view;
  }

  it('search: the reader’s account the mission holds is looked at first, even when one outside it was created before and lists the resource too', async () => {
    // acme-org, created first and outside this mission, lists main in `prod`; acme-late, in the
    // mission, lists main in `late-prod`, which the mission does not hold.
    const late = await adaAccount('acme-late', ['main', 'feat/y'], {
      'late-prod': 'name main',
      'late-dev': 'name feat/*',
    });
    const onLate = await issue([{ account_id: late.account.id, labels: ['late-dev'] }]);
    const id = raisedBy(await read('main', onLate), NOT_IN_MISSION);
    expect((await reachView(rig.ada, id)).finding).toMatchObject({
      kind: 'label',
      account: { id: late.account.id, name: 'acme-late' },
      facts: { placed: { id: late.ids['late-prod'] } },
    });
    expect(
      await rig.root.requests.service.decide(rig.ada, id, { resolution: 'grant' }),
    ).toMatchObject({ ok: true, request: { state: 'granted' } });
    const after = await rig.root.store.missions.getById(onLate.mission.id);
    expect(after?.accounts.map((c) => c.accountId)).toEqual([late.account.id]);
    expect(after?.accounts[0]?.labelIds).toEqual(
      expect.arrayContaining([late.ids['late-prod'], late.ids['late-dev']]),
    );
  });

  it('search: on two of the reader’s accounts outside the mission, both are offered and none picked; a yes adds the one picked alone', async () => {
    const two = await adaAccount('acme-two', ['far'], { 'two-label': 'name far' });
    const id = raisedBy(await read('far'), NOT_IN_MISSION);
    const view = await reachView(rig.ada, id);
    expect(view.finding).toMatchObject({
      kind: 'choose',
      candidates: [
        { kind: 'label', account: { id: far.id, name: 'acme-far' } },
        { kind: 'label', account: { id: two.account.id, name: 'acme-two' } },
      ],
    });
    expect(view.finding).not.toHaveProperty('account');
    expect(view.can_grant).toBe(true);
    expect(
      await rig.root.requests.service.decide(rig.ada, id, {
        resolution: 'grant',
        account_id: two.account.id,
      }),
    ).toMatchObject({ ok: true, request: { state: 'granted' } });
    const after = await rig.root.store.missions.getById(mission.mission.id);
    expect(after?.accounts.map((c) => c.accountId).sort()).toEqual([org.id, two.account.id].sort());
    expect(after?.accounts.find((c) => c.accountId === two.account.id)?.labelIds).toEqual([
      two.ids['two-label'],
    ]);
  });

  it('search: a yes naming no account when there is a choice, or one forged in the form, is refused and writes nothing', async () => {
    await adaAccount('acme-two', ['far'], { 'two-label': 'name far' });
    const daves = await createGithubAccount(rig.root.store, {
      firstUserId: dave.id,
      displayName: 'acme-dave',
      token: PAT,
      repository: REPO,
      branches: ['far'],
    });
    const id = raisedBy(await read('far'), NOT_IN_MISSION);
    const before = await rig.root.store.missions.getById(mission.mission.id);
    // None picked; an account Ada does not use; one of hers not listing it; another service's.
    for (const account_id of [undefined, daves.id, org.id, rig.account.id, 'no-such-account']) {
      expect(
        await rig.root.requests.service.decide(rig.ada, id, { resolution: 'grant', account_id }),
      ).toMatchObject({ ok: false, reason: 'invalid', problem: { code: 'invalid-account' } });
    }
    expect(await rig.root.store.missions.getById(mission.mission.id)).toEqual(before);
    expect(await rig.root.store.requests.getById(id)).toMatchObject({ state: 'open' });
    expect(await rig.root.store.audit.list({ act: 'reach-request-granted' })).toEqual([]);
  });

  it('search: the account the agent named is the only one looked at; a reader who does not use it reads exactly the screen of a resource that does not exist', async () => {
    const both = await issue([
      { account_id: org.id, labels: ['dev'] },
      { account_id: far.id, labels: ['far-label'] },
    ]);
    // main is on acme-carol too, Carol's own account outside the mission, but the agent named
    // acme-org, which Carol does not use.
    const carols = await createGithubAccount(rig.root.store, {
      firstUserId: carol.id,
      displayName: 'acme-carol',
      token: PAT,
      repository: REPO,
      branches: ['main'],
    });
    sortAccount(rig.root.store, carols.id, {
      labels: { 'carol-prod': { when: ['name main'], rights: reads } },
    });
    const named = (branch: string) =>
      rig.call(both, READ, { ...readOn(branch), vaubaan_account: 'acme-org' });
    const onOrg = raisedBy(await named('main'), NOT_IN_MISSION);
    const nowhere = raisedBy(await named('nope'), NOT_IN_MISSION);
    const screen = async (id: string) => {
      const {
        finding,
        accounts,
        can_grant,
        can_add_label,
        mission: of,
        reason,
      } = await reachView(carol, id);
      return { finding, accounts, can_grant, can_add_label, mission: of, reason };
    };
    const carolOnOrg = await screen(onOrg);
    expect(carolOnOrg).toMatchObject({ finding: { kind: 'not-found' }, can_grant: false });
    expect(await screen(nowhere)).toEqual(carolOnOrg);
    // Her screen names her own accounts only (offered for rediscovery), never acme-org, the
    // account the agent named, which she does not use, nor where main is.
    expect(carolOnOrg.accounts.map((a) => a.name).sort()).toEqual(['acme-carol', 'acme-far']);
    expect(JSON.stringify(carolOnOrg)).not.toContain('acme-org');
    expect(JSON.stringify(carolOnOrg)).not.toContain('carol-prod');
    expect(
      await rig.root.requests.service.decide(carol, onOrg, { resolution: 'grant' }),
    ).toMatchObject({ ok: false, reason: 'invalid', problem: { code: 'nothing-to-grant' } });
  });
});

describe('reach this resource: a mission holding no account of the service', () => {
  it('answers an existing and a nonexistent resource alike, from the mission alone, and asks nothing', async () => {
    const rig = await executionInstance({
      plugins: [githubPlugin],
      deps: { serviceFetch: mockFetch([]) },
    });
    try {
      const org = await createGithubAccount(rig.root.store, {
        firstUserId: rig.ada.id,
        displayName: 'acme-org',
        token: PAT,
        repository: REPO,
        branches: ['main'],
      });
      sortAccount(rig.root.store, org.id, {
        labels: { prod: { when: ['name main'], rights: reads } },
      });
      // The mission holds the Depot account only; acme-org lists main.
      const issued = await rig.root.missions.service.issue(rig.ada, {
        name: 'Depot only',
        accounts: [{ account_id: rig.account.id, labels: ['*root'] }],
      });
      if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
      const key = {
        mission: issued.mission,
        token: issued.token.secret,
        prefix: issued.token.prefix,
      };
      const existing = await rig.call(key, READ, readOn('main'));
      const nowhere = await rig.call(key, READ, readOn('nope'));
      expect(JSON.stringify(existing.error)).toBe(JSON.stringify(nowhere.error));
      expect(String(existing.error?.data?.reason)).toContain(
        'this mission holds no GitHub account',
      );
      expect(String(existing.error?.data?.reason)).toContain('(Edit mission)');
      expect(existing.error?.data?.request_url).toBeUndefined();
      expect(await rig.root.store.requests.listForMission(issued.mission.id)).toEqual([]);
    } finally {
      await rig.close();
    }
  });
});
