/**
 * The instance's own Fly app is never reached through the built-in label "account" (handbook
 * configuration, "Self resources"; risk model §7: an organization-wide call is an "account"
 * call). Through the real execution door, the real Fly plugin, a mocked upstream (never Fly):
 * `FLY_APP_NAME` names the instance's app, as Fly sets it in every machine.
 *
 * A mission picking only "account" lists the organization's apps, an "account" call charged
 * to "account"; a call naming the instance's app, or leaving the app out where that app is
 * the only one the account knows, is refused `resource-not-in-mission` and nothing reaches
 * Fly; with a label "name *" picked too, the instance's app is still in no label.
 */
import { flyPlugin } from '@vaubaan/plugin-fly';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { rightsAtTrustLevels, sortAccount } from '../../support/store/labels';

const SELF = 'vbn-dogfood';
const ORG = 'acme';
const TOKEN = 'FlyV1 fm2_0123456789abcdefghijklmnop';

interface Rig {
  readonly instance: ExecutionInstance;
  readonly upstream: MockFetch;
  readonly accountLabelId: string;
  picking(labels: readonly string[]): Promise<IssuedMission>;
}

async function openRig(apps: readonly string[]): Promise<Rig> {
  const upstream = mockFetch([
    { method: 'GET', url: /\/apps\?org_slug=acme/, body: { apps: [] } },
    { method: 'GET', url: /\/apps\//, body: { name: 'web' } },
    { method: 'POST', url: /\/restart/, body: { ok: true } },
  ]);
  const instance = await executionInstance({
    plugins: [flyPlugin],
    deps: { serviceFetch: upstream },
    env: { FLY_APP_NAME: SELF },
  });
  const account = await instance.root.store.accounts.create({
    service: 'fly',
    owner: { kind: 'user', id: instance.ada.id },
    displayName: 'Fly acme',
    credential: serializeSecret({
      kind: 'api-key',
      fields: { api_token: TOKEN, org_slug: ORG },
      metadata: {},
    }),
    metadata: { fields: { org_slug: ORG } },
  });
  await instance.root.store.accounts.syncDiscoveredResources(
    account.id,
    apps.map((name) => ({
      ref: name,
      displayName: name,
      serviceLabel: null,
      metadata: { org_slug: ORG },
    })),
  );
  const rights = rightsAtTrustLevels(instance.root.registry.get('fly')!.plugin.catalog, {
    observe: 'autonomous',
    operate: 'autonomous',
  });
  sortAccount(instance.root.store, account.id, {
    labels: { apps: { when: ['name *'], rights } },
    account: rights,
  });
  const accountLabelId = instance.root.store.accountSorting
    .sortingOf(account.id)
    .labels.find((l) => l.builtin === 'account')!.id;
  return {
    instance,
    upstream,
    accountLabelId,
    async picking(labels) {
      const issued = await instance.root.missions.service.issue(instance.ada, {
        name: `Picks ${labels.join(', ')}`,
        accounts: [{ account_id: account.id, labels: [...labels] }],
        expires_at: null,
      });
      if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
      return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
    },
  };
}

describe('the Fly app hosting the instance, on a mission picking "account"', () => {
  let rig: Rig | undefined;
  afterEach(async () => {
    await rig?.instance.close();
    rig = undefined;
  });

  it('lists the apps as an "account" call, charged to "account"', async () => {
    rig = await openRig([SELF, 'web']);
    const mission = await rig.picking(['*account']);
    const listed = await rig.instance.call(mission, 'fly__list_apps', {});
    expect(listed.error).toBeUndefined();
    expect(rig.upstream.calls.map((c) => c.url)).toEqual([
      expect.stringContaining('/apps?org_slug=acme'),
    ]);
    const [entry] = (
      await rig.instance.root.store.audit.list({ missionId: mission.mission.id })
    ).filter((e) => e.kind === 'call');
    expect(entry).toMatchObject({ decision: 'allowed', holding_ids: [rig.accountLabelId] });
  });

  it.each([
    ['fly__get_app', { app: SELF }],
    ['fly__restart_machine', { app: SELF, machine_id: '148e1234' }],
  ])("refuses %s naming the instance's app; nothing reaches Fly", async (tool, args) => {
    rig = await openRig([SELF, 'web']);
    for (const labels of [['*account'], ['apps', '*account']]) {
      const mission = await rig.picking(labels);
      const seen = rig.upstream.calls.length;
      const refused = await rig.instance.call(mission, tool, args);
      expect(refused.error?.data).toMatchObject({
        code: 'resource-not-in-mission',
        cited_ref: SELF,
      });
      expect(rig.upstream.calls.length).toBe(seen);
    }
  });

  it("refuses a call leaving the app out where the instance's app is the account's only one", async () => {
    rig = await openRig([SELF]);
    const mission = await rig.picking(['*account']);
    const refused = await rig.instance.call(mission, 'fly__get_app', {});
    expect(refused.error?.data).toMatchObject({ code: 'resource-not-in-mission', cited_ref: SELF });
    expect(rig.upstream.calls).toEqual([]);
  });
});
