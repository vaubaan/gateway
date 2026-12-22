/**
 * A plugin of one resource type, the root (vaubaan): its user labels hold that type and its
 * resource sits in one of them, so the engine decides every action on such a label, root's
 * included (`label-holdings.ts`). The screens read the same scope (`levelScopeOfActions`): the
 * Labels page offers the actions, the mission editor does not mark the label as offering
 * nothing, and the mission page shows its rights.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { scopeOfLabel } from '../../../src/lib/labels/rights-groups';
import { sortAccount } from '../../support/store/labels';
import { openVaubaanRig, PLATFORM_FREE, type VaubaanRig } from './support';

describe('a user label of a single-type plugin (vaubaan)', () => {
  let rig: VaubaanRig;
  let accountId: string;
  let actionIds: string[];

  beforeEach(async () => {
    rig = await openVaubaanRig();
    const ada = await rig.actor(rig.seeded.ada);
    const started = await rig.root.accounts.service.start(ada, 'vaubaan');
    if (started.kind !== 'connected') throw new Error('a Vaubaan account connects at once');
    accountId = started.account.id;
    sortAccount(rig.root.store, accountId, {
      labels: { mine: { level: 'account', rights: PLATFORM_FREE } },
    });
    actionIds = (rig.root.registry.get('vaubaan')?.plugin.actions ?? [])
      .filter((action) => action.deprecated !== true)
      .map((action) => action.id);
    expect(actionIds.length).toBeGreaterThan(0);
  });
  afterEach(() => rig.close());

  it('the Labels page offers it every action of the plugin', async () => {
    const view = await rig.root.accounts.sorting.view(await rig.actor(rig.seeded.ada), accountId);
    if (!view.ok) throw new Error(JSON.stringify(view));
    const mine = view.value.labels.find((label) => label.name === 'mine');
    expect(mine?.level).toBe('account');
    const scope = scopeOfLabel(view.value.catalog, mine?.level ?? null);
    expect([...(scope ?? [])].sort()).toEqual([...actionIds].sort());
  });

  it('the mission editor does not mark it as offering nothing, and lists its rights', async () => {
    const context = await rig.root.missions.service.issuanceContext(rig.seeded.ada);
    const mine = context
      .find((account) => account.id === accountId)
      ?.labels.find((label) => label.name === 'mine');
    expect(mine?.offers_nothing).toBe(false);
    expect(mine?.rights.map((right) => right.risk_id).sort()).toEqual(
      Object.keys(PLATFORM_FREE).sort(),
    );
  });

  it('the mission page shows its rights', async () => {
    const issued = await rig.root.missions.service.issue(rig.seeded.ada, {
      name: 'Platform through a label',
      accounts: [{ account_id: accountId, labels: ['mine'] }],
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const detail = await rig.root.missions.service.get(rig.seeded.ada, issued.mission.id);
    const mine = detail?.accounts
      .find((account) => account.id === accountId)
      ?.labels.find((label) => label.name === 'mine');
    expect(mine?.rights.map((right) => right.risk_id).sort()).toEqual(
      Object.keys(PLATFORM_FREE).sort(),
    );
    expect(mine?.actions.length).toBeGreaterThan(0);
  });
});
