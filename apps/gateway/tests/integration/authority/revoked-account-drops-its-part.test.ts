/**
 * A revoked account removes only its part of a mission (ADR
 * a-lost-account-is-lost-for-its-part-of-a-mission; spec §2.3, §4.1, §7.8): the mission keeps serving through its other accounts, a call
 * through the revoked one is refused `label-not-in-mission` (its labels left the mission;
 * `account-revoked` is no refusal code, spec §4.1), `tools/list` drops its
 * tools, the mission page and the management door say which account is gone, and
 * the audit names the user who revoked. Nothing widens.
 *
 * Real composition root on the `:memory:` store, two services: the Depot fixture
 * and Acme (`fakePlugin`).
 */
import type { AdminAuditEntry } from '@vaubaan/gateway-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fakePlugin } from '../../support/compose/testing';
import { serializeSecret } from '../../../src/server/accounts';
import type { MissionCatalog } from '../../../src/server/execution';
import {
  executionInstance,
  line,
  TEST_PUBLIC_URL,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { missionView } from '../../../src/server/vaubaan/views';
import type { AccountRecord, UserRecord } from '../../../src/server/store/types';
import { withServiceLabels } from '../../support/store/testing.ts';
import { heldBy, rightsOfLines, sortAccount } from '../../support/store/labels';

const DEPOT_READ = 'depot.read';
const ACME_READ = 'acme.read-things';

describe('a revoked account removes only its part of a mission', () => {
  let instance: ExecutionInstance;
  let acme: AccountRecord;
  let bob: UserRecord;

  beforeEach(async () => {
    instance = await executionInstance({ plugins: [fakePlugin()] });
    const { root, ada } = instance;
    acme = await root.store.accounts.create({
      service: 'acme',
      firstUserId: ada.id,
      displayName: 'Acme main',
      credential: serializeSecret({ kind: 'api-key', fields: { api_key: 'k' }, metadata: {} }),
    });
    await withServiceLabels(root.store, acme.id);
    await root.store.accounts.syncDiscoveredResources(acme.id, [
      // Labelled by the service: Acme's catalog qualifies risks by its service labels.
      { ref: 'main', displayName: 'main', serviceLabel: 'prod' },
    ]);
    bob = await root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|bob',
      email: 'bob@example.com',
      displayName: 'Bob',
    });
  });
  afterEach(async () => {
    await instance.close();
  });

  async function issueBoth(creator: UserRecord = instance.ada): Promise<IssuedMission> {
    sortAccount(instance.root.store, instance.account.id, {
      labels: {
        staging: {
          when: ['identifier app-staging', 'identifier scratch'],
          rights: rightsOfLines([line(DEPOT_READ)]),
        },
        prod: { when: ['identifier app-prod'], rights: rightsOfLines([line(DEPOT_READ)]) },
      },
    });
    const result = await instance.root.missions.service.issue(creator, {
      name: 'Everything I hold',
      accounts: [
        // The staging spaces in one label; app-prod in another the mission leaves out.
        { account_id: instance.account.id, labels: ['staging'] },
        heldBy(instance.root.store, acme.id, 'all', rightsOfLines([line(ACME_READ)])),
      ],
    });
    if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
    return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
  }

  const actorOf = async (user: UserRecord) => ({
    user,
    groups: await instance.root.store.groups.groupsOf(user.id),
  });

  async function toolNames(mission: IssuedMission): Promise<string[]> {
    const { body } = await instance.rpc(mission.token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    return (body.result?.tools as { name: string }[]).map((t) => t.name);
  }

  async function adminEntries(act: AdminAuditEntry['act']): Promise<AdminAuditEntry[]> {
    const entries = await instance.root.store.audit.list({ kind: 'admin' });
    return entries.filter(
      (e): e is typeof e & AdminAuditEntry => e.kind === 'admin' && e.act === act,
    );
  }

  it('the other account keeps serving; a call through the revoked one is outside the mission', async () => {
    const mission = await issueBoth();
    await instance.root.accounts.service.revoke(await actorOf(instance.ada), instance.account.id);

    const refused = await instance.call(mission, 'depot__read_item', { space: 'scratch' });
    expect(refused.error?.data).toMatchObject({
      code: 'label-not-in-mission',
      allowed_resources: [],
      account: { id: instance.account.id, name: 'Depot main' },
    });
    // P852: the ref stays off the refusal.
    expect(refused.error?.data).not.toHaveProperty('cited_ref');
    expect(instance.depot.calls).toHaveLength(0);

    const served = await instance.call(mission, 'acme__list_things', { space: 'main' });
    expect(served.error).toBeUndefined();

    // tools/list drops the revoked account's tools, keeps the others.
    const names = await toolNames(mission);
    expect(names).toContain('acme__list_things');
    expect(names.some((name) => name.startsWith('depot__'))).toBe(false);

    // The catalog says which account is lost.
    const response = await instance.root.execution.handlers.catalog(
      new Request(`${TEST_PUBLIC_URL}/mcp/catalog`, {
        headers: { authorization: `Bearer ${mission.token}` },
      }),
    );
    const catalog = (await response.json()) as MissionCatalog;
    expect(catalog.mission.state).toBe('active');
    expect(catalog.accounts.find((c) => c.id === instance.account.id)?.lost).toBe(
      'account-revoked',
    );
    expect(catalog.accounts.find((c) => c.id === acme.id)?.lost).toBeUndefined();
  });

  it('the mission page and the management door say which account is gone, for good', async () => {
    const mission = await issueBoth();
    await instance.root.accounts.service.revoke(await actorOf(instance.ada), instance.account.id);

    const detail = await instance.root.missions.service.get(instance.ada, mission.mission.id);
    expect(detail?.mission.status).toBe('active');
    expect(detail?.lost).toEqual([{ account_id: instance.account.id, cause: 'account-revoked' }]);
    expect(detail?.accounts.find((c) => c.id === instance.account.id)?.lost).toBe(
      'account-revoked',
    );
    // The kit handed to agents no longer names the lost account.
    expect(detail?.kit?.agent_instructions).toContain('Acme main');
    expect(detail?.kit?.agent_instructions).not.toContain('Depot main');

    const view = missionView(detail!, { missionId: 'calling-mission' }, (prefix) => prefix);
    expect(view.state).toBe('active');
    expect(view.lost_accounts).toEqual([
      { account_id: instance.account.id, cause: 'account-revoked' },
    ]);
  });

  it('the audit names the user who revoked and which mission lost which account', async () => {
    const mission = await issueBoth();
    await instance.root.accounts.service.revoke(await actorOf(instance.ada), instance.account.id);
    expect(await adminEntries('mission-orphaned')).toEqual([]);
    expect(await adminEntries('mission-account-lost')).toEqual([
      expect.objectContaining({
        user_id: instance.ada.id,
        object: { type: 'mission', id: mission.mission.id },
        after: expect.objectContaining({
          status: 'active',
          newly_lost: [{ account_id: instance.account.id, cause: 'account-revoked' }],
        }) as unknown,
      }),
    ]);
  });

  it('nothing widens on a lost account: no label of it is added by an edit', async () => {
    const mission = await issueBoth();
    await instance.root.accounts.service.revoke(await actorOf(instance.ada), instance.account.id);
    const { service } = instance.root.missions;
    const view = await service.editView(instance.ada, mission.mission.id);
    const draft = {
      ...view!.draft,
      accounts: view!.draft.accounts.map((account) =>
        account.account_id === instance.account.id
          ? { ...account, labels: ['staging', 'prod'] }
          : account,
      ),
    };
    const edited = await service.edit(instance.ada, mission.mission.id, {
      draft,
      revision: view!.revision,
    });
    expect(edited).toMatchObject({ ok: false, reason: 'refused' });
    expect(
      (await instance.root.store.missions.getById(mission.mission.id))?.accounts.find(
        (a) => a.accountId === instance.account.id,
      )?.labelIds,
    ).toHaveLength(1);
  });

  it('a mission whose every account is revoked is never stopped whole: each part is lost', async () => {
    const mission = await issueBoth();
    const ada = await actorOf(instance.ada);
    await instance.root.accounts.service.revoke(ada, instance.account.id);
    // Another millisecond: a loss recorded at the same instant is held back as the same act.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await instance.root.accounts.service.revoke(ada, acme.id);

    // The mission holds nothing any more: every call is refused, the mission stays active.
    const refused = await instance.call(mission, 'acme__list_things', { space: 'main' });
    expect(refused.error?.data).toMatchObject({
      code: 'label-not-in-mission',
      allowed_resources: [],
    });
    expect(await adminEntries('mission-orphaned')).toEqual([]);
    expect((await instance.root.store.missions.getById(mission.mission.id))?.status).toBe('active');
    const detail = await instance.root.missions.service.get(instance.ada, mission.mission.id);
    expect(detail?.lost.map((part) => [part.account_id, part.cause])).toEqual([
      [instance.account.id, 'account-revoked'],
      [acme.id, 'account-revoked'],
    ]);
    expect((await adminEntries('mission-account-lost')).map((e) => e.object.id)).toEqual([
      mission.mission.id,
      mission.mission.id,
    ]);
  });

  it('its creator removed from one account loses no part: the mission and its key keep serving, he no longer reaches it', async () => {
    const ada = await actorOf(instance.ada);
    for (const account of [instance.account, acme]) {
      await instance.root.accounts.service.addUser(ada, account.id, 'bob@example.com');
    }
    const mission = await issueBoth(bob);
    await instance.root.accounts.service.removeUser(ada, instance.account.id, bob.id);

    expect(
      (await instance.call(mission, 'depot__read_item', { space: 'scratch' })).error,
    ).toBeUndefined();
    expect(
      (await instance.call(mission, 'acme__list_things', { space: 'main' })).error,
    ).toBeUndefined();
    expect(await adminEntries('mission-orphaned')).toEqual([]);
    expect(await adminEntries('mission-account-lost')).toEqual([]);
    // Reach is derived from the users of its accounts: Ada reaches it, Bob no longer does.
    expect(await instance.root.missions.service.get(bob, mission.mission.id)).toBeNull();
    expect(
      (await instance.root.missions.service.get(instance.ada, mission.mission.id))?.lost,
    ).toEqual([]);
  });
});
