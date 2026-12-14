/**
 * The built-in label "open" holds the tools a plugin marks as touching no data of the account
 * (`noAccountDataTools`; ADR each-label-carries-its-rights-a-mission-picks-labels, amendment
 * 2026-12-14). A mission picks it like any label, ticked by default; it grants what its rights
 * grant, nothing until an owner opens it; only marked tools naming no resource go there. What a
 * mission holds is read in one place (`mission_held_labels`, migration 0064): its picks, plus
 * "open" on an account where it picks another label and has not left "open" out. Through the
 * real execution door, the test Depot plugin (`depot__regions` is marked), the real store.
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { MissionDraft } from '../../../src/lib/missions/model';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';

const SPACES = [
  { ref: 'app-staging', env: 'staging' },
  { ref: 'app-prod', env: 'prod' },
];
const OPEN = '*open';

describe('the label "open"', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  type Spec = Parameters<typeof sortAccount>[2];
  /** The Depot account sorted: staging and prod by `env`, with the rights given. */
  async function sorted(spec: Partial<Spec> = {}, env: Record<string, string> = {}) {
    rig ??= await executionInstance({ spaces: SPACES, env });
    return sortAccount(rig.root.store, rig.account.id, {
      labels: {
        staging: { when: ['env staging'], rights: spec.labels?.staging?.rights ?? {} },
        prod: { when: ['env prod'], rights: {} },
      },
      ...(spec.account ? { account: spec.account } : {}),
      ...(spec.open ? { open: spec.open } : {}),
    });
  }

  /** A mission on the Depot account; `labels` left out: every label, as the form ticks them. */
  async function issue(labels?: string[]) {
    const issued = await rig!.root.missions.service.issue(rig!.ada, {
      name: 'Regions',
      accounts: [{ account_id: rig!.account.id, ...(labels ? { labels } : {}) }],
      expires_at: null,
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  }

  const held = (missionId: string) =>
    rig!.root.store.accountSorting.pickedLabels(missionId, rig!.account.id);
  const regions = (mission: Awaited<ReturnType<typeof issue>>, args = {}) =>
    rig!.call(mission, 'depot__regions', args);

  it('edge 4: is ticked by default and grants nothing until an owner opens it', async () => {
    const ids = await sorted();
    const mission = await issue();
    expect(held(mission.mission.id)).toContain(ids[OPEN]);
    const closed = await regions(mission);
    expect(closed.error?.data).toMatchObject({ code: 'risk-not-accepted' });
    expect(rig!.depot.calls).toEqual([]);

    await sorted({ open: { 'depot.regions': 'auto' } });
    expect((await regions(mission)).error).toBeUndefined();
    expect(rig!.depot.calls.map((c) => c.tool)).toEqual(['depot__regions']);
  });

  it('edge 1: an unmarked tool naming nothing goes to "account", even with "open" open', async () => {
    await sorted({ open: { 'depot.regions': 'auto', 'depot.profile': 'auto' } });
    const mission = await issue();
    const whoami = await rig!.call(mission, 'depot__whoami', {});
    expect(whoami.error?.data).toMatchObject({ code: 'risk-not-accepted' });
    expect(rig!.depot.calls).toEqual([]);
  });

  it('edge 2: a marked tool naming a space is decided on that space\'s label, not on "open"', async () => {
    await sorted({ open: { 'depot.regions': 'auto', 'depot.read': 'auto' } });
    const mission = await issue();
    const onStaging = await regions(mission, { space: 'app-staging' });
    expect(onStaging.error?.data).toMatchObject({ code: 'risk-not-accepted' });
    expect(rig!.depot.calls).toEqual([]);

    await sorted({
      labels: { staging: { rights: { 'depot.read': 'auto' } } },
      open: { 'depot.regions': 'auto' },
    });
    expect((await regions(mission, { space: 'app-staging' })).error).toBeUndefined();
  });

  it('edge 5: the instance\'s own resources never go through "open"', async () => {
    await sorted(
      { open: { 'depot.regions': 'auto', 'depot.read': 'auto' } },
      { VAUBAAN_SELF_RESOURCES: 'depot:app-prod' },
    );
    const mission = await issue();
    const self = await regions(mission, { space: 'app-prod' });
    expect(self.error?.data).toMatchObject({
      code: 'resource-not-in-mission',
      cited_ref: 'app-prod',
    });
    expect(rig!.depot.calls).toEqual([]);
  });

  it('a mission left without any other label of the account holds no "open" there', async () => {
    const ids = await sorted({ open: { 'depot.regions': 'auto' } });
    const mission = await issue(['staging', OPEN]);
    expect(held(mission.mission.id).sort()).toEqual([ids[OPEN], ids.staging].sort());
    // An owner deletes staging, confirmed: the mission picks nothing else on the account.
    sortAccount(rig!.root.store, rig!.account.id, {
      labels: { prod: { when: ['env prod'], rights: {} } },
      open: { 'depot.regions': 'auto' },
      confirmedBy: rig!.ada.id,
    });
    expect(held(mission.mission.id)).toEqual([]);
    const record = await rig!.root.store.missions.getById(mission.mission.id);
    expect(record?.accounts.find((c) => c.accountId === rig!.account.id)?.labelIds).toEqual([]);
    expect((await regions(mission)).error).toBeDefined();
    expect(rig!.depot.calls).toEqual([]);
    // "open" alone is no label picked: a draft asking only for it is refused.
    const only = await rig!.root.missions.service.issue(rig!.ada, {
      name: 'Only open',
      accounts: [{ account_id: rig!.account.id, labels: [OPEN] }],
      expires_at: null,
    });
    expect(only).toMatchObject({ ok: false });
  });

  it('unticking and ticking "open" again are mission edits: judged, versioned, audited', async () => {
    const ids = await sorted({
      labels: { staging: { rights: { 'depot.read': 'auto' } } },
      open: { 'depot.regions': 'auto' },
    });
    const mission = await issue();
    const id = mission.mission.id;
    const edit = async (labels: string[]) => {
      const view = await rig!.root.missions.service.editView(rig!.ada, id);
      const draft: MissionDraft = {
        ...view!.draft,
        accounts: view!.draft.accounts.map((c) => ({ ...c, labels })),
      };
      return rig!.root.missions.service.edit(rig!.ada, id, { draft, revision: view!.revision });
    };
    const versions = async () => (await rig!.root.store.missionVersions.list(id)).length;
    const audits = async () =>
      (await rig!.root.store.audit.list({ kind: 'admin' })).filter(
        (e) => e.kind === 'admin' && e.act === 'mission-changed',
      ).length;
    const before = { versions: await versions(), audits: await audits() };

    expect(await edit(['staging', 'prod', '*account'])).toMatchObject({ ok: true });
    expect(held(id)).not.toContain(ids[OPEN]);
    expect((await regions(mission)).error?.data).toMatchObject({ code: 'risk-not-accepted' });
    expect(await versions()).toBe(before.versions + 1);
    expect(await audits()).toBe(before.audits + 1);

    expect(await edit(['staging', 'prod', '*account', OPEN])).toMatchObject({ ok: true });
    expect(held(id)).toContain(ids[OPEN]);
    expect((await regions(mission)).error).toBeUndefined();
    expect(await versions()).toBe(before.versions + 2);
    expect(await audits()).toBe(before.audits + 2);
  });
});
