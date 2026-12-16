/**
 * An account of one resource (`paths.singleResource`: a Gmail mailbox; risk model
 * "Single-resource accounts"): a call naming no resource is a call on that resource, decided on
 * its label. Root is still shown, on the rules page, in the mission form and in a request, and a
 * mission may pick it (ADR a-plugin-declares-its-resource-tree-from-root): it decides nothing
 * the resource's label decides. Only while the account holds exactly one resource that is not
 * the instance's own: a second one, or an instance-hosting one, brings the general rule back
 * (a call naming nothing decided on root), read at each call and each page with nothing written. Through the real execution door
 * and services, the test Depot plugin declaring an account of one space; `depot__whoami` names
 * no space.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { FRESH_RESOURCE_STALE_GRACE_MS } from '../../../src/server/store/repositories/accounts';
import {
  DEPOT,
  depotSecret,
  executionInstance,
  type ExecutionInstance,
} from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';

const ACCOUNT = '*root';
const PROFILE = 'depot.profile';
const READ = 'depot.read';

describe('an account of one resource', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
    vi.useRealTimers();
  });

  async function start(
    spaces: readonly string[] = ['inbox'],
    env: Record<string, string> = {},
  ): Promise<ExecutionInstance> {
    rig = await executionInstance({
      singleResource: true,
      spaces: spaces.map((ref) => ({ ref, env: 'prod' })),
      env,
    });
    return rig;
  }

  /** "inbox" holds the space of that name; root is opened on the profile. */
  const sort = (r: ExecutionInstance, inbox: Record<string, 'auto'>, accountId = r.account.id) =>
    sortAccount(r.root.store, accountId, {
      labels: { inbox: { when: ['identifier inbox'], rights: inbox } },
      account: { [PROFILE]: 'auto' },
    });

  async function issue(r: ExecutionInstance, labels: string[]) {
    const issued = await r.root.missions.service.issue(r.ada, {
      name: 'Mailbox',
      accounts: [{ account_id: r.account.id, labels }],
      expires_at: null,
    });
    return issued;
  }
  async function issued(r: ExecutionInstance, labels: string[]) {
    const result = await issue(r, labels);
    if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
    return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
  }

  const actor = async (r: ExecutionInstance) => ({
    user: r.ada,
    groups: await r.root.store.groups.groupsOf(r.ada.id),
  });
  async function rulesPage(r: ExecutionInstance, accountId = r.account.id) {
    const view = await r.root.accounts.sorting.view(await actor(r), accountId);
    if (!view.ok) throw new Error(JSON.stringify(view));
    return view.value;
  }
  async function formLabels(r: ExecutionInstance, accountId = r.account.id) {
    const context = await r.root.missions.service.issuanceContext(r.ada);
    return context.find((c) => c.id === accountId)?.labels.map((l) => l.name);
  }

  it("edge 1: a call naming nothing is decided on the resource's label, not on root", async () => {
    const r = await start();
    sort(r, { [READ]: 'auto' });
    const mission = await issued(r, ['inbox', ACCOUNT]);
    // Root, picked, allows the profile; the mailbox's label does not: refused.
    const closed = await r.call(mission, 'depot__whoami', {});
    expect(closed.error?.data).toMatchObject({ code: 'risk-not-accepted' });
    expect(r.depot.calls).toEqual([]);

    sort(r, { [READ]: 'auto', [PROFILE]: 'auto' });
    expect((await r.call(mission, 'depot__whoami', {})).error).toBeUndefined();
    expect(r.depot.calls.map((c) => c.tool)).toEqual(['depot__whoami']);
  });

  it('edge 2: root is shown on the rules page, the form and a request, and may be picked', async () => {
    const r = await start();
    sort(r, { [READ]: 'auto' });
    const page = await rulesPage(r);
    expect(page.single_resource).toBe(true);
    expect(page.labels.map((l) => l.name)).toContain(ACCOUNT);
    expect(await formLabels(r)).toEqual([ACCOUNT, 'inbox']);
    expect(await issue(r, ['inbox', ACCOUNT])).toMatchObject({ ok: true });

    // A request for one more account of the service: a second account of one space.
    const second = await r.root.store.accounts.create({
      service: DEPOT,
      owner: { kind: 'user', id: r.ada.id },
      displayName: 'Depot second',
      credential: serializeSecret(depotSecret('sk-depot-second')),
    });
    await r.root.store.accounts.syncDiscoveredResources(second.id, [
      { ref: 'inbox', displayName: 'inbox', serviceLabel: 'prod' },
    ]);
    const secondIds = sort(r, { [READ]: 'auto' }, second.id);
    const mission = await issued(r, ['inbox']);
    await r.call(mission, 'vaubaan__request_account', { service: DEPOT, reason: 'Two boxes.' });
    const [request] = (await r.root.store.requests.listForMission(mission.mission.id)).filter(
      (q) => q.kind === 'account',
    );
    const view = await r.root.requests.service.view(r.ada, request!.id);
    if (view.outcome !== 'ok' || view.view.kind !== 'account')
      throw new Error(JSON.stringify(view));
    const offered = view.view.accounts.find((a) => a.id === second.id)?.labels.map((l) => l.name);
    expect(offered).toEqual([ACCOUNT, 'inbox']);
    const granted = await r.root.requests.service.decide(r.ada, request!.id, {
      resolution: 'grant',
      account_id: second.id,
      label_id: secondIds[ACCOUNT],
    });
    expect(granted).toMatchObject({ ok: true });
    expect((await r.root.store.missions.getById(mission.mission.id))!.accounts).toHaveLength(2);
  });

  it("edge 3: the instance's own resource is never the account's one resource", async () => {
    const r = await start(['inbox'], { VAUBAAN_SELF_RESOURCES: `${DEPOT}:inbox` });
    sort(r, { [READ]: 'auto', [PROFILE]: 'auto' });
    expect((await rulesPage(r)).single_resource).toBe(false);
    expect(await formLabels(r)).toContain(ACCOUNT);
    // The general rule: a call naming nothing is decided on root.
    const mission = await issued(r, [ACCOUNT]);
    expect((await r.call(mission, 'depot__whoami', {})).error).toBeUndefined();
    const self = await r.call(mission, 'depot__read_item', { space: 'inbox' });
    expect(self.error?.data).toMatchObject({ code: 'resource-not-in-mission' });
    expect(r.depot.calls.map((c) => c.tool)).toEqual(['depot__whoami']);
  });

  it('edge 4: a second resource sends a call naming nothing to root, and loading the pages writes nothing', async () => {
    const r = await start();
    sort(r, { [READ]: 'auto' });
    expect((await rulesPage(r)).single_resource).toBe(true);
    expect(await formLabels(r)).toContain(ACCOUNT);

    await r.root.store.accounts.syncDiscoveredResources(r.account.id, [
      { ref: 'inbox', displayName: 'inbox', serviceLabel: 'prod' },
      { ref: 'archive', displayName: 'archive', serviceLabel: 'prod' },
    ]);
    const changes = () =>
      (r.root.store.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
    const before = changes();
    const page = await rulesPage(r);
    const form = await formLabels(r);
    expect(changes()).toBe(before);
    expect(page.single_resource).toBe(false);
    expect(page.labels.map((l) => l.name)).toContain(ACCOUNT);
    expect(form).toContain(ACCOUNT);

    // A call naming nothing goes to root again: the mailbox's label lacks the profile.
    const mission = await issued(r, ['inbox', ACCOUNT]);
    expect((await r.call(mission, 'depot__whoami', {})).error).toBeUndefined();
    const without = await issued(r, ['inbox']);
    expect((await r.call(without, 'depot__whoami', {})).error?.data).toMatchObject({
      code: 'risk-not-accepted',
    });
  });

  it('a discovery that no longer finds the second resource makes the account single again', async () => {
    // Only `Date` is faked: the store stamps and the grace are read from it.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-14T09:00:00.000Z') });
    const r = await start(['inbox', 'archive']);
    sort(r, { [READ]: 'auto', [PROFILE]: 'auto' });
    expect((await rulesPage(r)).single_resource).toBe(false);
    // Past the grace a fresh ref gets, the service lists the inbox alone.
    vi.setSystemTime(Date.now() + FRESH_RESOURCE_STALE_GRACE_MS + 1_000);
    r.depot.scriptDiscovery(async () => [
      { service: DEPOT, ref: 'inbox', displayName: 'inbox', serviceLabel: 'prod' },
    ]);
    const found = await r.root.accounts.service.discover(await actor(r), r.account.id);
    expect(found).toMatchObject({ ok: true });
    const archive = (await r.root.store.accounts.listResources(r.account.id)).find(
      (x) => x.ref === 'archive',
    );
    expect(archive?.staleSince).not.toBeNull();
    expect((await rulesPage(r)).single_resource).toBe(true);
    expect(await formLabels(r)).toContain(ACCOUNT);
    const mission = await issued(r, ['inbox']);
    expect((await r.call(mission, 'depot__whoami', {})).error).toBeUndefined();
  });

  it('a yes adding a label keeps a root picked before the account held one resource', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-14T09:00:00.000Z') });
    const r = await start(['inbox', 'archive']);
    const ids = sortAccount(r.root.store, r.account.id, {
      labels: {
        inbox: { when: ['identifier inbox'], rights: { [READ]: 'auto' } },
        notes: { when: ['identifier notes'], rights: { [READ]: 'auto' } },
      },
      account: { [PROFILE]: 'auto' },
    });
    const mission = await issued(r, ['inbox', ACCOUNT]);
    // The archive is no longer found: one resource left, root still offered and kept.
    vi.setSystemTime(Date.now() + FRESH_RESOURCE_STALE_GRACE_MS + 1_000);
    await r.root.store.accounts.syncDiscoveredResources(r.account.id, [
      { ref: 'inbox', displayName: 'inbox', serviceLabel: 'prod' },
    ]);
    expect(await formLabels(r)).toContain(ACCOUNT);
    const grant = await r.root.missions.service.judgeLabelGrant(
      mission.mission.id,
      r.account.id,
      ids.notes!,
    );
    if (!grant.ok) throw new Error(JSON.stringify(grant));
    expect(grant.accounts[0]?.labelIds).toEqual(
      expect.arrayContaining([ids[ACCOUNT], ids.inbox, ids.notes]),
    );
  });
});
