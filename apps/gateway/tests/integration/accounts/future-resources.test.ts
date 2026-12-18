/**
 * What becomes of a resource a rule matches later (risk model §4.7 "Future resources"; intent
 * "Choose what becomes of a resource a rule will match later"): `auto` places it at once,
 * `never` keeps it in Unsorted, `approval` asks a user of the account ("Put app-new in
 * apps?"), the hold being the request. A call on a held resource is refused like any resource of
 * Unsorted: it raises "sort this resource" (`tests/integration/requests/sort-resource.test.ts`). Decided once, at its first sight (a
 * discovery or a creating call), never when a page loads. Through the real composition root,
 * the Depot fixture plugin (spaces), missions issued through the mission service.
 */
import type { AdminAuditEntry } from '@vaubaan/gateway-core';
import type { Resource } from '@vaubaan/plugin-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RuleFuture } from '../../../src/lib/labels/sorting';
import { FRESH_RESOURCE_STALE_GRACE_MS } from '../../../src/server/store/repositories/accounts';
import { DEPOT, executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';
import { browserSubscription, fakePushTransport } from '../../support/notifications/testing';
import type { RootDeps } from '../../../src/server/compose/root';
import type { PushPayload } from '../../../src/server/notifications/notification';

const READ = 'depot.read';
const CREATE = 'depot.uncategorized-write';
const space = (ref: string): Resource => ({ service: DEPOT, ref, displayName: ref });

describe('a resource a rule matches later', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
    vi.useRealTimers();
  });

  /** "apps" catches `app-*` with `future`; "account" allows creating a space. */
  async function start(future: RuleFuture, deps?: RootDeps) {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-14T09:00:00.000Z') });
    const r = await executionInstance({
      spaces: [{ ref: 'app-staging' }, { ref: 'scratch' }],
      ...(deps ? { deps } : {}),
    });
    rig = r;
    const ids = sortAccount(r.root.store, r.account.id, {
      labels: { apps: { when: ['identifier app-*'], future, rights: { [READ]: 'auto' } } },
      account: { [CREATE]: 'auto' },
    });
    const issued = await r.root.missions.service.issue(r.ada, {
      name: 'Apps',
      accounts: [{ account_id: r.account.id, labels: ['apps', '*root'] }],
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const mission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    return { r, ids, mission };
  }

  const actor = async (r: ExecutionInstance) => ({
    user: r.ada,
    groups: await r.root.store.groups.groupsOf(r.ada.id),
  });

  /** A discovery that lists these spaces besides the two seeded. */
  async function discovers(r: ExecutionInstance, ...refs: string[]) {
    r.depot.scriptDiscovery(async () => [
      space('app-staging'),
      space('scratch'),
      ...refs.map(space),
    ]);
    expect(await r.root.accounts.service.discover(await actor(r), r.account.id)).toMatchObject({
      ok: true,
    });
  }

  const holdsOf = (r: ExecutionInstance) => r.root.store.resourceHolds.ofAccount(r.account.id);

  async function rulesPage(r: ExecutionInstance) {
    const view = await r.root.accounts.sorting.view(await actor(r), r.account.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    return view.value;
  }

  const reads = (
    r: ExecutionInstance,
    m: Awaited<ReturnType<typeof start>>['mission'],
    ref: string,
  ) => r.call(m, 'depot__read_item', { space: ref });

  it('auto: a space discovered after the save is in its label at once; nothing is held', async () => {
    const { r, mission } = await start('auto');
    await discovers(r, 'app-new');
    expect(holdsOf(r)).toEqual([]);
    expect((await reads(r, mission, 'app-new')).error).toBeUndefined();
  });

  it('never: what is there at the save is placed; a later space stays in Unsorted, a call on it asks to sort it', async () => {
    const { r, mission } = await start('never');
    expect((await reads(r, mission, 'app-staging')).error).toBeUndefined();
    await discovers(r, 'app-new');
    expect(holdsOf(r)).toMatchObject([{ state: 'never' }]);

    const refused = await reads(r, mission, 'app-new');
    expect(refused.error?.data).toMatchObject({ code: 'resource-not-in-mission' });
    expect(String(refused.error?.data?.hint)).toContain('A request to sort it was raised');
    expect(r.depot.calls.map((c) => c.args.space)).toEqual(['app-staging']);

    const line = (await rulesPage(r)).resources.find((x) => x.ref === 'app-new');
    expect(line).toMatchObject({ label: null, held: { state: 'never', label: 'apps' } });
    // The next discovery leaves it as it is: it is not new any more.
    await discovers(r, 'app-new');
    expect(holdsOf(r)).toHaveLength(1);
  });

  it('ask: a user of the account is asked, the refusal asks to sort it; a yes places it from the next call, audited', async () => {
    const { r, mission } = await start('approval');
    await discovers(r, 'app-new');
    const waiting = await r.root.accounts.placements.waitingFor(r.ada);
    expect(waiting).toMatchObject([
      { resource_ref: 'app-new', label: 'apps', account_id: r.account.id },
    ]);
    expect(waiting[0]?.href).toContain(`/accounts/${r.account.id}#held-app-new`);

    const refused = await reads(r, mission, 'app-new');
    expect(refused.error?.data).toMatchObject({ code: 'resource-not-in-mission' });
    expect(String(refused.error?.data?.hint)).toContain(
      "'app-new' of account 'Depot main' is in Unsorted",
    );

    expect(await r.root.accounts.placements.answer(r.ada, r.account.id, 'app-new', true)).toEqual({
      ok: true,
      placed: true,
    });
    expect(holdsOf(r)).toEqual([]);
    expect((await reads(r, mission, 'app-new')).error).toBeUndefined();
    const audit = (await r.root.store.audit.list({
      kind: 'admin',
    })) as unknown as AdminAuditEntry[];
    expect(audit.filter((e) => e.act === 'resource-placement-answered')).toMatchObject([
      { user_id: r.ada.id, after: { resource: 'app-new', placed: true } },
    ]);
    // Answered: nothing waits any more, a second answer is refused.
    expect(await r.root.accounts.placements.waitingFor(r.ada)).toEqual([]);
    expect(
      await r.root.accounts.placements.answer(r.ada, r.account.id, 'app-new', false),
    ).toMatchObject({ ok: false, reason: 'not-found' });
  });

  it('ask: the users it rings hear of it on their devices, as of a request, naming no resource; never does not tell', async () => {
    const push = fakePushTransport();
    const { r } = await start('approval', { notificationTransport: push });
    const added = await r.root.notifications.devices.add(r.ada, {
      subscription: browserSubscription('ada-phone'),
      label: 'Phone',
    });
    if (!added.ok) throw new Error(added.problem);
    await discovers(r, 'app-new');
    await r.root.notifications.idle();
    const payloads = push.sent.map((sent) => JSON.parse(sent.payload) as PushPayload);
    expect(payloads).toEqual([
      expect.objectContaining({
        body: 'Depot main: a rule asks whether a new resource goes into its label. Open it to answer.',
        url: `/accounts/${r.account.id}#labels`,
      }),
    ]);
    expect(JSON.stringify(payloads)).not.toContain('app-new');
    // Seen again, it is no longer new: nobody is told twice.
    await discovers(r, 'app-new');
    await r.root.notifications.idle();
    expect(push.sent).toHaveLength(1);
  });

  it('never: nobody is told of a space a rule keeps out', async () => {
    const push = fakePushTransport();
    const { r } = await start('never', { notificationTransport: push });
    const added = await r.root.notifications.devices.add(r.ada, {
      subscription: browserSubscription('ada-phone'),
      label: 'Phone',
    });
    if (!added.ok) throw new Error(added.problem);
    await discovers(r, 'app-new');
    await r.root.notifications.idle();
    expect(push.sent).toEqual([]);
  });

  it('ask: a no keeps it out; a later discovery does not ask again', async () => {
    const { r, mission } = await start('approval');
    await discovers(r, 'app-new');
    await r.root.accounts.placements.answer(r.ada, r.account.id, 'app-new', false);
    expect(holdsOf(r)).toMatchObject([{ state: 'refused', decidedByUserId: r.ada.id }]);
    await discovers(r, 'app-new');
    expect(await r.root.accounts.placements.waitingFor(r.ada)).toEqual([]);
    const refused = await reads(r, mission, 'app-new');
    expect(refused.error?.data).toMatchObject({ code: 'resource-not-in-mission' });
    expect(String(refused.error?.data?.hint)).toContain('A request to sort it was raised');
  });

  it('only a user of the account answers', async () => {
    const { r } = await start('approval');
    await discovers(r, 'app-new');
    const bob = await r.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|bob',
      email: 'bob@example.com',
      displayName: 'Bob',
    });
    expect(await r.root.accounts.placements.waitingFor(bob)).toEqual([]);
    expect(await r.root.accounts.placements.answer(bob, r.account.id, 'app-new', true)).toEqual({
      ok: false,
      reason: 'not-a-user',
    });
    expect(holdsOf(r)).toMatchObject([{ state: 'asked' }]);
  });

  it('a stale space coming back is not new: no hold', async () => {
    const { r, mission } = await start('auto');
    await discovers(r, 'app-old');
    // The rule turns to "never"; app-old goes stale past its grace, then comes back.
    sortAccount(r.root.store, r.account.id, {
      labels: { apps: { when: ['identifier app-*'], future: 'never', rights: { [READ]: 'auto' } } },
      account: { [CREATE]: 'auto' },
    });
    vi.setSystemTime(Date.now() + FRESH_RESOURCE_STALE_GRACE_MS + 1_000);
    await discovers(r);
    await discovers(r, 'app-old');
    expect(holdsOf(r)).toEqual([]);
    expect((await reads(r, mission, 'app-old')).error).toBeUndefined();
  });

  it('a space the mission creates follows the same choice', async () => {
    const { r, mission } = await start('never');
    r.depot.scriptDiscovery(async () => [space('app-staging'), space('scratch')]);
    r.depot.script(async () => ({
      content: [{ type: 'text', text: JSON.stringify({ created: { ref: 'app-made' } }) }],
    }));
    expect(
      (await r.call(mission, 'depot__create_space', { space: 'app-made' })).error,
    ).toBeUndefined();
    expect(holdsOf(r)).toMatchObject([{ state: 'never' }]);
    r.depot.script(null);
    expect((await reads(r, mission, 'app-made')).error?.data).toMatchObject({
      code: 'resource-not-in-mission',
    });
  });

  it('an owner putting a held space in a label by hand releases it; other edits do not', async () => {
    const { r, mission } = await start('never');
    await discovers(r, 'app-new');
    const page = await rulesPage(r);
    const draft = {
      revision: page.revision,
      labels: [{ id: page.labels.find((l) => l.name === 'apps')?.id, name: 'applications' }],
      rules: page.rules.map(({ label, operator, future, conditions }) => ({
        label: label === 'apps' ? 'applications' : label,
        operator,
        future,
        conditions,
      })),
    };
    // A rename (and the rules saved again, every rule rewritten): still held.
    expect(await r.root.accounts.sorting.save(await actor(r), r.account.id, draft)).toMatchObject({
      ok: true,
    });
    expect(holdsOf(r)).toHaveLength(1);
    expect((await reads(r, mission, 'app-new')).error?.data).toMatchObject({
      code: 'resource-not-in-mission',
    });

    const after = await rulesPage(r);
    const byHand = {
      revision: after.revision,
      labels: after.labels
        .filter((l) => l.builtin === null)
        .map((l) => ({ id: l.id, name: l.name })),
      rules: [
        {
          label: 'applications',
          operator: 'or' as const,
          future: 'auto' as const,
          conditions: [{ field: 'name', glob: 'app-new', negated: false }],
        },
        ...after.rules.map(({ label, operator, future, conditions }) => ({
          label,
          operator,
          future,
          conditions,
        })),
      ],
    };
    expect(await r.root.accounts.sorting.save(await actor(r), r.account.id, byHand)).toMatchObject({
      ok: true,
    });
    expect(holdsOf(r)).toEqual([]);
    expect((await reads(r, mission, 'app-new')).error).toBeUndefined();
  });

  it('deleting the label a hold waits for drops the hold', async () => {
    const { r, ids } = await start('approval');
    await discovers(r, 'app-new');
    sortAccount(r.root.store, r.account.id, {
      labels: { other: { when: ['identifier zzz'] } },
      account: { [CREATE]: 'auto' },
      confirmedBy: r.ada.id,
    });
    expect(ids.apps).toBeDefined();
    expect(holdsOf(r)).toEqual([]);
    expect(await r.root.accounts.placements.waitingFor(r.ada)).toEqual([]);
  });

  it('loading the pages and refusing a call writes no hold', async () => {
    const { r, mission } = await start('approval');
    await discovers(r, 'app-new');
    const before = JSON.stringify(holdsOf(r));
    const count = () =>
      r.root.store.db.prepare<[], { n: number }>('SELECT count(*) AS n FROM resource_holds').get()
        ?.n;
    // A space the store has never seen, named by a call: no hold until discovery records it.
    await reads(r, mission, 'app-unseen');
    await rulesPage(r);
    await r.root.accounts.placements.waitingFor(r.ada);
    await r.root.missions.service.issuanceContext(r.ada);
    expect(JSON.stringify(holdsOf(r))).toBe(before);
    expect(count()).toBe(1);
  });
});
