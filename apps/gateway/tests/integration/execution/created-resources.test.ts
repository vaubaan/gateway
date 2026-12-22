/**
 * What a mission creates is recorded on its account, where the account's rules place it
 * (ADR each-label-carries-its-rights-a-mission-picks-labels: "a resource is created where
 * the rules place it"), through the execution door: the real composition root on the `:memory:`
 * store, the `depot` fixture plugin whose `depot__create_space` is declared in
 * `resourceCreatingTools` and read by `createdResources` (a scripted answer
 * `{ "created": { "ref", "name" } }`), missions issued through the mission
 * service.
 *
 * Creating a space is an account-level write: the missions here pick "account" too
 * (`accountWide`). Spec §8 (audit).
 */
import type { AdminAuditEntry } from '@vaubaan/gateway-core';
import type { Resource } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_SPACES,
  DEPOT,
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
  WHOLE_ACCOUNT_LABEL,
} from '../../support/execution/testing';
import { JUST_CREATED_SENTENCE } from '../../../src/server/execution/reach-ask';

/** `depot__create_space` has no risk of its own: the fallback write covers it. */
const CREATE = 'depot.uncategorized-write';
const READ = 'depot.read';

const space = (ref: string): Resource => ({ service: DEPOT, ref, displayName: ref });
const SEEDED: readonly Resource[] = DEFAULT_SPACES.map((s) => ({
  ...space(s.ref),
  ...(s.env ? { env: s.env } : {}),
}));

describe('execution door: a resource the mission creates is recorded where the rules place it', () => {
  let instance: ExecutionInstance;

  beforeEach(async () => {
    instance = await executionInstance();
  });
  afterEach(async () => {
    await instance.close();
  });

  const idle = (): Promise<void> => instance.root.accounts.discoveryAfterCall.idle();

  /** The service answers the creation with the new space, as Miro answers a board. */
  function createsSpace(ref: string, name = `Space ${ref}`): void {
    instance.depot.script(async () => ({
      content: [{ type: 'text', text: JSON.stringify({ created: { ref, name } }) }],
    }));
  }

  async function addedEntries(): Promise<AdminAuditEntry[]> {
    const records = await instance.root.store.audit.list({ kind: 'admin' });
    return (records as unknown as AdminAuditEntry[]).filter(
      (e) => e.act === 'mission-resources-added',
    );
  }

  async function rowOf(ref: string) {
    const rows = await instance.root.store.accounts.listResources(instance.account.id);
    return rows.find((r) => r.ref === ref);
  }

  /** What the stored mission picks: nothing a call creates is ever written into it. */
  async function picksOf(mission: IssuedMission) {
    return (await instance.root.store.missions.getById(mission.mission.id))?.accounts;
  }

  it('a mission whose label the rules give the new space reaches it on its very next call', async () => {
    const mission = await instance.issue({
      policy: [line(CREATE), line(READ)],
      wholeAccount: true,
      accountWide: true,
    });
    // The service lists the new space late: discovery does not return it yet.
    instance.depot.scriptDiscovery(async () => [...SEEDED]);
    createsSpace('fresh');

    const created = await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    expect(created.error).toBeUndefined();

    // Recorded before the answer left: the row and the audit entry; the mission unchanged.
    const row = await rowOf('fresh');
    expect(row).toMatchObject({ displayName: 'Space fresh', staleSince: null });
    expect(await picksOf(mission)).toEqual(mission.mission.accounts);

    // Answered by the plugin, not refused by the classifier nor by the resource stage.
    instance.depot.script(async (_ctx, tool, args) => ({
      content: [{ type: 'text', text: JSON.stringify({ tool, args }) }],
    }));
    const read = await instance.call(mission, 'depot__read_item', { space: 'fresh' });
    expect(read.error).toBeUndefined();
    expect(instance.depot.calls.at(-1)?.ctx.resources.map((r) => r.ref)).toContain('fresh');

    const [entry, ...more] = await addedEntries();
    expect(more).toHaveLength(0);
    expect(entry).toMatchObject({
      user_id: instance.ada.id,
      object: { type: 'mission', id: mission.mission.id },
      before: null,
      after: {
        cause: 'created-by-the-mission',
        account_id: instance.account.id,
        tool: 'depot__create_space',
        refs: ['fresh'],
      },
    });
    expect(JSON.stringify(entry)).not.toContain('"args"');
  });

  it('a mission whose labels name spaces one by one does not reach what it created', async () => {
    const mission = await instance.issue({
      policy: [line(CREATE), line(READ)],
      spaces: ['scratch'],
      accountWide: true,
    });
    instance.depot.scriptDiscovery(async () => [...SEEDED]);
    createsSpace('fresh');

    expect(
      (await instance.call(mission, 'depot__create_space', { space: 'fresh' })).error,
    ).toBeUndefined();
    expect(await rowOf('fresh')).toBeDefined();
    // The rules put `fresh` in no label the mission picks: refused, as any space outside it.
    const read = await instance.call(mission, 'depot__read_item', { space: 'fresh' });
    expect(read.error?.data).toMatchObject({ code: 'label-not-in-mission', request_id: null });
    // P852, B: the ref stays off the refusal, the record of the call keeps it; created by this
    // mission before its discovery ran, it raises no request (the just-created sentence).
    expect(read.error?.data).not.toHaveProperty('cited_ref');
    expect(read.error?.data?.hint).toContain(JUST_CREATED_SENTENCE);
    expect(await instance.root.store.requests.listForMission(mission.mission.id)).toEqual([]);
    const calls = await instance.root.store.audit.list({
      missionId: mission.mission.id,
      kind: 'call',
    });
    expect(calls.find((e) => e.kind === 'call' && e.decision === 'refused')).toMatchObject({
      resource_ref: 'fresh',
    });
    expect(await picksOf(mission)).toEqual(mission.mission.accounts);
  });

  it('another mission calling what this one just created, before its discovery ran, gets the common refusal and raises its request (P852)', async () => {
    const creator = await instance.issue({
      policy: [line(CREATE), line(READ)],
      spaces: ['scratch'],
      accountWide: true,
    });
    const other = await instance.issue({
      policy: [line(CREATE), line(READ)],
      spaces: ['scratch'],
      accountWide: true,
    });
    instance.depot.scriptDiscovery(async () => [...SEEDED]);
    createsSpace('fresh');
    expect(
      (await instance.call(creator, 'depot__create_space', { space: 'fresh' })).error,
    ).toBeUndefined();
    const read = await instance.call(other, 'depot__read_item', { space: 'fresh' });
    expect(read.error?.data).toMatchObject({
      code: 'label-not-in-mission',
      request_id: expect.any(String) as unknown,
    });
    expect(read.error?.data?.hint).not.toContain(JUST_CREATED_SENTENCE);
    const raised = await instance.root.store.requests.listForMission(other.mission.id);
    expect(raised.map((q) => [q.sort, q.cited?.ref])).toEqual([['reach-resource', 'fresh']]);
    // The creator's own call still gets the exception.
    const own = await instance.call(creator, 'depot__read_item', { space: 'fresh' });
    expect(own.error?.data?.hint).toContain(JUST_CREATED_SENTENCE);
  });

  it('the discovery that does not list it yet does not mark it stale, and looks again', async () => {
    const mission = await instance.issue({
      policy: [line(CREATE), line(READ)],
      wholeAccount: true,
      accountWide: true,
    });
    instance.depot.scriptDiscovery(async () => [...SEEDED]);
    createsSpace('fresh');

    await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    // The first attempt ran and missed the space; the retry waits (2 s): stop it there.
    await vi.waitFor(() => expect(instance.depot.discoveries()).toBe(1), { interval: 5 });
    await instance.root.accounts.discoveryAfterCall.stop();

    expect((await rowOf('fresh'))?.staleSince).toBeNull();
    const read = await instance.call(mission, 'depot__read_item', { space: 'fresh' });
    expect(read.error).toBeUndefined();
  });

  it('a discovery that returns it ends the retries: one attempt, the row kept as discovery describes it', async () => {
    const mission = await instance.issue({
      policy: [line(CREATE)],
      spaces: ['scratch'],
      accountWide: true,
    });
    instance.depot.scriptDiscovery(async () => [
      ...SEEDED,
      { ...space('fresh'), displayName: 'Fresh (listed)' },
    ]);
    createsSpace('fresh');

    await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    await idle();

    expect(instance.depot.discoveries()).toBe(1);
    expect(await rowOf('fresh')).toMatchObject({
      displayName: 'Fresh (listed)',
      staleSince: null,
    });
    const discovered = (await instance.root.store.audit.list({
      kind: 'admin',
    })) as unknown as AdminAuditEntry[];
    expect(discovered.find((e) => e.act === 'resources-discovered')?.after).toMatchObject({
      cause: 'after-a-call',
      attempts: 1,
    });
  });

  it('on an account that knew nothing, a label held now and later reaches what the mission created', async () => {
    const empty = await executionInstance({ spaces: [] });
    try {
      const mission = await empty.issue({
        policy: [line(CREATE), line(READ)],
        wholeAccount: true,
        accountWide: true,
      });
      empty.depot.script(async () => ({
        content: [{ type: 'text', text: JSON.stringify({ created: { ref: 'first' } }) }],
      }));

      await empty.call(mission, 'depot__create_space', { space: 'first' });
      const stored = await empty.root.store.missions.getById(mission.mission.id);
      expect(stored?.accounts).toEqual(mission.mission.accounts);

      empty.depot.script(async () => ({ content: [{ type: 'text', text: 'ok' }] }));
      const read = await empty.call(mission, 'depot__read_item', { space: 'first' });
      expect(read.error).toBeUndefined();
    } finally {
      await empty.close();
    }
  });

  it('every mission picking the label the rules give it reaches it; nothing is written into either', async () => {
    const policy = [line(CREATE), line(READ)];
    const other = await instance.issue({
      policy,
      wholeAccount: true,
      accountWide: true,
      name: 'Another mission, the same label',
    });
    const mission = await instance.issue({ policy, wholeAccount: true, accountWide: true });
    instance.depot.scriptDiscovery(async () => [...SEEDED]);
    createsSpace('fresh');

    await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    expect((await addedEntries())[0]?.after).toMatchObject({ refs: ['fresh'] });
    expect(await picksOf(mission)).toEqual(mission.mission.accounts);
    expect(await picksOf(other)).toEqual(other.mission.accounts);
    instance.depot.script(async () => ({ content: [{ type: 'text', text: 'ok' }] }));
    expect(
      (await instance.call(other, 'depot__read_item', { space: 'fresh' })).error,
    ).toBeUndefined();
    expect(
      (await instance.call(mission, 'depot__read_item', { space: 'fresh' })).error,
    ).toBeUndefined();
  });

  it('a new row carries the labels whose pattern it matches; a known one keeps its user edits and its service label', async () => {
    const { accounts } = instance.root.store;
    const scratch = instance.resources.find((r) => r.ref === 'scratch')!;
    await accounts.setResourceDisplayName(scratch.id, 'My scratch');
    const mission = await instance.issue({
      policy: [line(CREATE)],
      spaces: ['app-staging'],
      accountWide: true,
    });
    instance.depot.scriptDiscovery(async () => [...SEEDED]);

    createsSpace('fresh');
    await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    expect(await rowOf('fresh')).toMatchObject({
      labels: [WHOLE_ACCOUNT_LABEL],
      serviceLabel: null,
    });

    // The plugin answers a space the account already lists: user edits stay.
    createsSpace('scratch', 'Scratch upstream');
    await instance.call(mission, 'depot__create_space', { space: 'scratch' });
    expect(await rowOf('scratch')).toMatchObject({
      id: scratch.id,
      displayName: 'My scratch',
      serviceLabel: 'staging',
    });
    expect(await picksOf(mission)).toEqual(mission.mission.accounts);
  });

  it('a creating answer naming a listed space without its parent or rule fields keeps the ones the row has', async () => {
    const { accounts } = instance.root.store;
    // As a discovery lists it: a parent and an `env` rule field a label's rule reads.
    await accounts.upsertDiscoveredResources(instance.account.id, [
      { ref: 'scratch', displayName: 'scratch', parentRef: 'org-a', fields: { env: 'staging' } },
    ]);
    expect(await rowOf('scratch')).toMatchObject({
      parentRef: 'org-a',
      fields: { env: 'staging' },
    });
    const mission = await instance.issue({
      policy: [line(CREATE)],
      wholeAccount: true,
      accountWide: true,
    });
    instance.depot.scriptDiscovery(async () => [...SEEDED]);

    // The answer names the space and nothing of its parent or fields.
    createsSpace('scratch', 'Scratch upstream');
    expect(
      (await instance.call(mission, 'depot__create_space', { space: 'scratch' })).error,
    ).toBeUndefined();
    expect(await rowOf('scratch')).toMatchObject({
      parentRef: 'org-a',
      fields: { env: 'staging' },
    });
  });

  it('its activity says what the mission created, whether or not its labels reach it', async () => {
    const mission = await instance.issue({
      policy: [line(CREATE), line(READ)],
      spaces: ['scratch'],
      accountWide: true,
    });
    instance.depot.scriptDiscovery(async () => [...SEEDED]);
    createsSpace('fresh');
    await instance.call(mission, 'depot__create_space', { space: 'fresh' });

    const missionLog = await instance.root.store.missionLogs.getByMission(mission.mission.id);
    const events = await instance.root.store.missionLogs.listEvents(missionLog!.id);
    expect(events.find((e) => e.kind === 'resources-created')).toMatchObject({
      actorUserId: instance.ada.id,
      details: {
        tool: 'depot__create_space',
        account_id: instance.account.id,
        refs: ['fresh'],
      },
    });
  });

  it('nothing is recorded on a declined call, an unreadable answer, or the instance’s own resource', async () => {
    const mission = await instance.issue({
      policy: [line(CREATE)],
      spaces: ['scratch'],
      accountWide: true,
    });
    instance.depot.scriptDiscovery(async () => [...SEEDED]);

    instance.depot.script(async () => ({
      isError: true,
      content: [{ type: 'text', text: JSON.stringify({ created: { ref: 'declined' } }) }],
    }));
    await instance.call(mission, 'depot__create_space', { space: 'declined' });
    instance.depot.script(async () => ({ content: [{ type: 'text', text: 'created!' }] }));
    await instance.call(mission, 'depot__create_space', { space: 'unread' });
    createsSpace('Not A Ref');
    await instance.call(mission, 'depot__create_space', { space: 'x' });

    expect(await rowOf('declined')).toBeUndefined();
    expect(await rowOf('unread')).toBeUndefined();
    expect(await rowOf('x')).toBeUndefined();
    expect(await picksOf(mission)).toEqual(mission.mission.accounts);
    expect(await addedEntries()).toHaveLength(0);
  });

  it('a failure to record it never changes the answer of the creating call', async () => {
    const mission = await instance.issue({
      policy: [line(CREATE)],
      spaces: ['scratch'],
      accountWide: true,
    });
    instance.depot.scriptDiscovery(async () => [...SEEDED]);
    createsSpace('fresh');
    const { accounts } = instance.root.store;
    const original = accounts.upsertDiscoveredResources.bind(accounts);
    accounts.upsertDiscoveredResources = async () => {
      throw new Error('disk full');
    };
    try {
      const body = await instance.call(mission, 'depot__create_space', { space: 'fresh' });
      expect(body.error).toBeUndefined();
      expect(body.result?.isError).toBeUndefined();
    } finally {
      accounts.upsertDiscoveredResources = original;
    }
    expect(await addedEntries()).toHaveLength(0);
  });
});

describe('execution door: the instance’s own resource is never recorded', () => {
  it('a created ref the configuration names as the instance’s own is left out', async () => {
    const instance = await executionInstance({ env: { VAUBAAN_SELF_RESOURCES: `${DEPOT}:home` } });
    try {
      const mission = await instance.issue({
        policy: [line(CREATE)],
        spaces: ['scratch'],
        accountWide: true,
      });
      instance.depot.scriptDiscovery(async () => [...SEEDED]);
      instance.depot.script(async () => ({
        content: [{ type: 'text', text: JSON.stringify({ created: { ref: 'home' } }) }],
      }));
      await instance.call(mission, 'depot__create_space', { space: 'home' });
      const rows = await instance.root.store.accounts.listResources(instance.account.id);
      expect(rows.some((r) => r.ref === 'home')).toBe(false);
      const stored = await instance.root.store.missions.getById(mission.mission.id);
      expect(stored?.accounts).toEqual(mission.mission.accounts);
    } finally {
      await instance.close();
    }
  });
});
