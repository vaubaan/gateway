/**
 * Discovery after a creating call (ADR created-resources-join-the-mission),
 * through the execution door: the real composition root on the `:memory:`
 * store, the SDK 6 `depot` fixture plugin whose `depot__create_space` is declared in
 * `creatingTools`, missions issued through the mission service.
 *
 * Spec §0 "Resource" (refreshed after a call that creates one), §3.1
 * "Resource selection" (a whole-account mission reaches it), §8 (audit).
 */
import type { AdminAuditEntry } from '@vaubaan/gateway-core';
import type { Resource } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_SPACES,
  DEPOT,
  executionInstance,
  line,
  type ExecutionInstance,
} from '../../support/execution/testing';

/** `depot__create_space` carries the root action of its own (SDK 6: no fallback risk). */
const CREATE = 'depot.space-create';
const READ = 'depot.read';

/** A space as the SDK 6 Depot's discovery lists it: its type, its rule field `env`. */
const space = (ref: string): Resource => ({ service: DEPOT, ref, displayName: ref, type: 'space' });
const SEEDED: readonly Resource[] = DEFAULT_SPACES.map((s) => ({
  ...space(s.ref),
  ...(s.env ? { fields: { env: s.env } } : {}),
}));

describe('execution door: discovery after a creating call', () => {
  let instance: ExecutionInstance;

  beforeEach(async () => {
    instance = await executionInstance();
  });
  afterEach(async () => {
    await instance.close();
  });

  const idle = (): Promise<void> => instance.root.accounts.discoveryAfterCall.idle();

  async function discoveryEntries(): Promise<AdminAuditEntry[]> {
    const records = await instance.root.store.audit.list({ kind: 'admin' });
    return (records as unknown as AdminAuditEntry[]).filter(
      (e) => e.act === 'resources-discovered',
    );
  }

  it('a successful creating call schedules one discovery, audited with its cause', async () => {
    // A space action too: the fixture picks the label `everything` only when it carries one,
    // and the new space lands there (risk model §4.7: created where the rules place it).
    const mission = await instance.issue({
      policy: [line(CREATE), line(READ)],
      wholeAccount: true,
      accountWide: true,
    });
    instance.depot.scriptDiscovery(async () => [...SEEDED, space('fresh')]);

    const body = await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    expect(body.error).toBeUndefined();
    await idle();

    expect(instance.depot.discoveries()).toBe(1);
    const refs = (await instance.root.store.accounts.listResources(instance.account.id)).map(
      (r) => r.ref,
    );
    expect(refs).toContain('fresh');
    const entries = await discoveryEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      user_id: instance.ada.id,
      object: { type: 'account', id: instance.account.id },
      after: {
        ok: true,
        count: SEEDED.length + 1,
        error: null,
        cause: 'after-a-call',
        mission_id: mission.mission.id,
        tool: 'depot__create_space',
        added: 1,
        attempts: 1,
      },
    });
    // The account page reads the same record: "last checked" names the call.
    const account = await instance.root.store.accounts.getById(instance.account.id);
    expect(account?.metadata?.discovery).toMatchObject({
      ok: true,
      afterCall: { missionId: mission.mission.id, tool: 'depot__create_space' },
    });
  });

  it('a mission holding a label reaches the new resource that carries it on its next call', async () => {
    // The label `staging` (rule `env staging`): what discovery lists in staging, now and later.
    const mission = await instance.issue({
      policy: [line(CREATE), line(READ)],
      holds: 'staging',
      accountWide: true,
    });
    // Discovered in staging: the label `staging` reaches it.
    instance.depot.scriptDiscovery(async () => [
      ...SEEDED,
      { ...space('fresh'), fields: { env: 'staging' } },
    ]);

    // Never discovered: the call gives no `env`, so no rule places it in `staging` (risk model
    // §6: a field the call does not give matches nothing); refused, nothing executed.
    const before = await instance.call(mission, 'depot__read_item', { space: 'fresh' });
    expect(before.error?.data?.code).toBe('label-not-in-mission');
    expect(instance.depot.calls).toHaveLength(0);

    await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    await idle();
    expect(instance.depot.calls.map((c) => c.tool)).toEqual(['depot__create_space']);

    const after = await instance.call(mission, 'depot__read_item', { space: 'fresh' });
    expect(after.error).toBeUndefined();
    expect(instance.depot.calls.at(-1)?.ctx.resources.map((r) => r.ref)).toContain('fresh');
  });

  it('a resource a mission holding a label does not reach is refused with a hint that says when one is', async () => {
    // `app-prod` has the field `env prod`, not the `env staging` of the label the mission holds.
    const mission = await instance.issue({ policy: [line(READ)], holds: 'staging' });

    const body = await instance.call(mission, 'depot__read_item', { space: 'app-prod' });
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    // P852, B: what the mission holds on an account is told only of the account the agent named,
    // so the answer does not depend on which account lists the resource.
    expect(body.error?.data?.hint).not.toContain('an item labelled later');
    const named = await instance.call(mission, 'depot__read_item', {
      space: 'app-prod',
      vaubaan_account: 'Depot main',
    });
    expect(named.error?.data?.code).toBe('label-not-in-mission');
    expect(named.error?.data?.hint).toContain(
      "an item labelled later is reached from the next call, one relabelled out of it no longer is. A resource this mission creates through the gateway lands where the account's rules place it.",
    );
  });

  it('a refused creating call schedules nothing', async () => {
    // The mission does not accept the creation risk: refused before execution.
    const mission = await instance.issue({ policy: [line(READ)], wholeAccount: true });

    const body = await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    await idle();

    expect(instance.depot.discoveries()).toBe(0);
    expect(await discoveryEntries()).toHaveLength(0);
  });

  it('a creating call that failed upstream, or that the plugin declined, schedules nothing', async () => {
    // A space action too: the fixture picks the label `everything` only when it carries one,
    // and the new space lands there (risk model §4.7: created where the rules place it).
    const mission = await instance.issue({
      policy: [line(CREATE), line(READ)],
      wholeAccount: true,
      accountWide: true,
    });

    instance.depot.script(async () => {
      throw new Error('upstream 500');
    });
    const failed = await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    expect(failed.result?.isError).toBe(true);

    instance.depot.script(async () => ({
      isError: true,
      content: [{ type: 'text', text: 'declined' }],
    }));
    const declined = await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    expect(declined.result?.isError).toBe(true);
    await idle();

    expect(instance.depot.discoveries()).toBe(0);
  });

  // What a call of another tool schedules (nothing) and how a burst coalesces are the
  // scheduler's own rules, pinned by `src/server/accounts/discovery-after-call.test.ts`.
  // This one stays: it proves the door's wiring does not wait for the discovery.
  it('the agent is answered before the discovery runs', async () => {
    // A space action too: the fixture picks the label `everything` only when it carries one,
    // and the new space lands there (risk model §4.7: created where the rules place it).
    const mission = await instance.issue({
      policy: [line(CREATE), line(READ)],
      wholeAccount: true,
      accountWide: true,
    });
    let started = false;
    instance.depot.scriptDiscovery(async () => {
      started = true;
      return [...SEEDED, space('fresh')];
    });

    const body = await instance.call(mission, 'depot__create_space', { space: 'fresh' });
    expect(body.error).toBeUndefined();
    expect(started).toBe(false);
    await idle();
    expect(started).toBe(true);
  });
});
