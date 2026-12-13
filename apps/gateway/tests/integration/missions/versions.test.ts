/**
 * The versions of a mission's configuration and their rollback (spec §4.2 "History",
 * §8 "Retention"), over the real composition root and store.
 *
 * What is proven here:
 *
 *   - every write path leaves exactly one version, with its cause and its author:
 *     issuance (by a person, by a mission through the `vaubaan` plugin), an edit, a
 *     claim's new end, a label an owner deleted, a rollback; a write that moves nothing
 *     leaves none, and neither does a resource the rules put in a picked label later nor a
 *     label's rights changed by an owner (the mission picks labels, never items or rights);
 *   - restoring a version brings its configuration back as a NEW version, same key and
 *     same counters, under the creator's authority now (a label removed since is left out,
 *     and said); creator only; nothing changes when the version is already the
 *     configuration;
 *   - versions are immutable, survive the audit's retention purge, and go only with
 *     their mission.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { budgetMissionOf } from '../../../src/server/budget';
import { sameConfig } from '../../../src/lib/missions/versions';
import type { MissionDraft } from '../../../src/server/missions';
import type { MissionVersionRecord } from '../../../src/server/store/types';
import {
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { sortInto, type Composition } from './labelled';
import { LabelHeldError } from '../../../src/server/store/errors';

const READ = 'depot.read';
const WRITE = 'depot[staging].write';

describe('mission versions', () => {
  let rig: ExecutionInstance;
  let mission: IssuedMission;
  /** The Depot's labels: `staging` (reads 3), `scratch` (reads and writes), "account". */
  let ids: Record<string, string>;

  const sorting = (
    labels: Record<string, { when?: readonly string[]; with?: Composition }> = {
      staging: {
        when: ['identifier app-staging', 'identifier app-later'],
        with: { policy: [line(READ, 3)] },
      },
      scratch: { when: ['identifier scratch'], with: { policy: [line(READ, 1), line(WRITE, 2)] } },
    },
    confirmedBy?: string,
  ) => {
    ids = sortInto(rig.root, rig.account, labels, { policy: [line(READ, 1)] }, confirmedBy);
  };

  beforeEach(async () => {
    rig = await executionInstance();
    sorting();
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Test mission',
      accounts: [{ account_id: rig.account.id, labels: ['staging'] }],
      expires_at: null,
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    mission = { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  });
  afterEach(async () => {
    await rig.close();
  });

  const service = () => rig.root.missions.service;
  const versions = (id = mission.mission.id): Promise<MissionVersionRecord[]> =>
    rig.root.store.missionVersions.list(id);
  const latest = async (id = mission.mission.id): Promise<MissionVersionRecord> => {
    const [first] = await versions(id);
    if (!first) throw new Error('no version');
    return first;
  };
  /** The creator's edit: the mission's own draft with `change` applied. */
  const edit = async (change: (draft: MissionDraft) => MissionDraft) => {
    const current = await view();
    return service().edit(rig.ada, mission.mission.id, {
      draft: change(current.draft),
      revision: current.revision,
    });
  };
  const view = async () => {
    const found = await service().editView(rig.ada, mission.mission.id);
    if (!found) throw new Error('no edit view');
    return found;
  };
  const picking = (labels: string[]) => (draft: MissionDraft) => ({
    ...draft,
    accounts: draft.accounts.map((c) => ({ ...c, labels })),
  });

  it('issuance is version 1, by its creator', async () => {
    const [v1, ...rest] = await versions();
    expect(rest).toEqual([]);
    expect(v1).toMatchObject({
      number: 1,
      cause: 'issued',
      author: { kind: 'person', userId: rig.ada.id },
      restoredFrom: null,
      changes: null,
      config: { name: 'Test mission', expires_at: null },
    });
    expect(v1?.config.accounts).toEqual([{ account_id: rig.account.id, label_ids: [ids.staging] }]);
  });

  it('a mission issued by an agent through the vaubaan plugin is version 1 by that mission', async () => {
    const issued = await service().issue(
      rig.ada,
      {
        name: 'Prepared by an agent',
        accounts: [{ account_id: rig.account.id, labels: ['staging'] }],
        expires_at: null,
      },
      { issuedBy: { missionId: mission.mission.id } },
    );
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    expect(await versions(issued.mission.id)).toMatchObject([
      {
        number: 1,
        cause: 'issued',
        author: { kind: 'mission', missionId: mission.mission.id, userId: rig.ada.id },
      },
    ]);
  });

  it('an edit is one version, which lists what moved; an edit that moves nothing is none', async () => {
    const unchanged = await edit((draft) => draft);
    expect(unchanged).toMatchObject({ ok: true });
    expect(await versions()).toHaveLength(1);

    const result = await edit((draft) => ({
      ...picking(['staging', 'scratch'])(draft),
      name: 'Renamed',
    }));
    expect(result).toMatchObject({ ok: true });
    const all = await versions();
    expect(all.map((v) => [v.number, v.cause])).toEqual([
      [2, 'edit'],
      [1, 'issued'],
    ]);
    expect(all[0]).toMatchObject({
      author: { kind: 'person', userId: rig.ada.id },
      changes: { name_changed: true, labels_added: 1 },
      config: { accounts: [{ account_id: rig.account.id, label_ids: [ids.staging, ids.scratch] }] },
    });
  });

  it('a resource the rules put in a picked label later is reached without a version: nothing is written into the mission', async () => {
    await rig.root.store.accounts.syncDiscoveredResources(rig.account.id, [
      ...rig.resources.map((r) => ({
        ref: r.ref,
        displayName: r.displayName,
        serviceLabel: r.serviceLabel,
      })),
      { ref: 'app-later', displayName: 'app-later', serviceLabel: 'staging' },
    ]);
    expect(
      (await rig.call(mission, 'depot__read_item', { space: 'app-later' })).error,
    ).toBeUndefined();
    expect(await versions()).toHaveLength(1);
  });

  it("a label's rights changed by an owner leave no version: they are the label's, never the mission's", async () => {
    sorting({
      staging: { when: ['identifier app-staging'], with: { policy: [line(READ, 9)] } },
      scratch: { when: ['identifier scratch'], with: { policy: [line(READ, 1)] } },
    });
    expect(await versions()).toHaveLength(1);
  });

  it('a label an owner deletes, once confirmed, is one version of each mission picking it, by that owner', async () => {
    await edit(picking(['staging', 'scratch']));
    expect(await versions()).toHaveLength(2);
    const kept = {
      staging: { when: ['identifier app-staging'], with: { policy: [line(READ, 3)] } },
    };
    // Unconfirmed: refused with the missions picking it, nothing written.
    expect(() => sorting(kept)).toThrow(LabelHeldError);
    try {
      sorting(kept);
    } catch (error) {
      expect((error as LabelHeldError).labels).toEqual(['scratch']);
      expect((error as LabelHeldError).missions).toEqual([
        { id: mission.mission.id, name: mission.mission.name, reaches_nothing: false },
      ]);
    }
    expect(await versions()).toHaveLength(2);
    expect(
      rig.root.store.accountSorting.pickedLabels(mission.mission.id, rig.account.id),
    ).toContain(ids.scratch);

    sorting(kept, rig.ada.id);
    expect(await latest()).toMatchObject({
      number: 3,
      cause: 'edit',
      author: { kind: 'person', userId: rig.ada.id },
      changes: { labels_removed: 1 },
      config: { accounts: [{ account_id: rig.account.id, label_ids: [ids.staging] }] },
    });
    // Its last label leaving, the mission reaches nothing on the account: the list says so.
    try {
      sorting({});
      expect.unreachable('a picked label left without confirmation');
    } catch (error) {
      expect((error as LabelHeldError).missions).toEqual([
        { id: mission.mission.id, name: mission.mission.name, reaches_nothing: true },
      ]);
    }
    sorting({}, rig.ada.id);
    expect((await latest()).number).toBe(4);
    // Deleting a label no mission picks writes nothing more, and needs no confirmation.
    sorting({});
    expect(await versions()).toHaveLength(4);
  });

  it('a claim answered with a new end is one version, by who answered', async () => {
    const claim = await rig.root.store.requests.create({
      missionId: mission.mission.id,
      kind: 'claim',
      riskId: READ,
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    await rig.root.store.requests.decideClaim(claim.id, rig.ada.id, (ctx) => {
      ctx.setMissionExpiry('2098-12-01T00:00:00.000Z');
      return { state: 'granted', decision: { resolution: 'extend-expiry' } };
    });
    expect(await latest()).toMatchObject({
      number: 2,
      cause: 'claim-granted',
      author: { kind: 'person', userId: rig.ada.id },
      config: { expires_at: '2098-12-01T00:00:00.000Z' },
    });
  });

  describe('restore', () => {
    /** Two edits: v2 picks `scratch` too, v3 renames and picks "account" too. */
    async function twoEdits() {
      await edit(picking(['staging', 'scratch']));
      await edit((draft) => ({
        ...picking(['staging', 'scratch', '*account'])(draft),
        name: 'Second name',
      }));
      expect((await versions()).map((v) => v.number)).toEqual([3, 2, 1]);
    }

    it('brings version 1 back as version 4, same key, same counters', async () => {
      await rig.call(mission, 'depot__read_item', { space: 'app-staging' });
      await twoEdits();
      const tokens = await rig.root.store.missions.listTokens(mission.mission.id);

      const restored = await service().restore(rig.ada, mission.mission.id, 1);
      expect(restored).toMatchObject({ ok: true, version: 4, restored_from: 1, dropped: [] });

      const all = await versions();
      expect(all.map((v) => v.number)).toEqual([4, 3, 2, 1]);
      const [v4] = all;
      const v1 = all.at(-1);
      expect(v4).toMatchObject({
        cause: 'rollback',
        restoredFrom: 1,
        author: { kind: 'person', userId: rig.ada.id },
      });
      expect(v4 && v1 && sameConfig(v4.config, v1.config)).toBe(true);
      // History is never rewritten: versions 2 and 3 are as they were.
      expect(all[1]?.config.name).toBe('Second name');

      expect(await rig.root.store.missions.listTokens(mission.mission.id)).toEqual(tokens);
      const stored = await rig.root.store.missions.getById(mission.mission.id);
      const usage = await rig.root.budget.usageOf(budgetMissionOf(stored!), new Date());
      expect([...usage.consumed.values()]).toEqual([1]);
      // The agent's next call sees version 1 again: `scratch` is no longer reached.
      expect(
        (await rig.call(mission, 'depot__write_item', { space: 'scratch' })).error?.data?.code,
      ).toBe('resource-not-in-mission');

      const audit = (await rig.root.store.audit.list({ kind: 'admin' })).filter(
        (e) => e.kind === 'admin' && e.act === 'mission-changed',
      );
      expect(audit.at(-1)).toMatchObject({ after: { restored_from: 1 } });
    });

    it('restores the current configuration as nothing', async () => {
      await twoEdits();
      expect(await service().restore(rig.ada, mission.mission.id, 3)).toMatchObject({
        ok: true,
        version: null,
      });
      expect(await versions()).toHaveLength(3);
    });

    it('leaves out a label removed from its account since, and says so', async () => {
      await twoEdits();
      await service().restore(rig.ada, mission.mission.id, 1);
      // An owner deletes `scratch`: version 3 can no longer pick it.
      sorting({ staging: { when: ['identifier app-staging'], with: { policy: [line(READ, 3)] } } });
      const restored = await service().restore(rig.ada, mission.mission.id, 3);
      expect(restored).toMatchObject({ ok: true, version: 5 });
      if (!restored.ok) throw new Error('refused');
      expect(restored.dropped).toEqual([
        'A label of Depot main is left out: it was removed from the account since.',
      ]);
      const builtin = rig.root.store.accountSorting
        .sortingOf(rig.account.id)
        .labels.find((l) => l.builtin === 'account');
      expect([...((await latest()).config.accounts[0]?.label_ids ?? [])].sort()).toEqual(
        [ids.staging, builtin?.id].sort(),
      );
    });

    it('is the creator’s alone, and not on a revoked mission', async () => {
      await twoEdits();
      const bob = await rig.root.store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 'bob',
        email: 'bob@example.com',
      });
      expect(await service().restore(bob, mission.mission.id, 1)).toEqual({
        ok: false,
        reason: 'not-found',
      });
      expect(await service().restore(rig.ada, mission.mission.id, 99)).toEqual({
        ok: false,
        reason: 'not-found',
      });
      await rig.root.store.missions.setStatus(mission.mission.id, 'revoked');
      expect(await service().restore(rig.ada, mission.mission.id, 1)).toMatchObject({
        ok: false,
        reason: 'inactive',
      });
    });

    it('is offered on the history to the creator, worded', async () => {
      await twoEdits();
      const history = await service().history(rig.ada, mission.mission.id);
      expect(history?.restorable).toBe(true);
      expect(history?.versions.map((v) => [v.number, v.cause, v.current])).toEqual([
        [3, 'edit', true],
        [2, 'edit', false],
        [1, 'issued', false],
      ]);
      expect(history?.versions[0]?.author).toEqual({
        kind: 'person',
        label: 'ada@example.com',
        mission_id: null,
      });
      expect(history?.versions[0]?.clauses).toEqual(
        expect.arrayContaining(['renamed', '1 label added']),
      );
      expect(history?.versions[0]?.details).toEqual(
        expect.arrayContaining([
          'Renamed from “Test mission” to “Second name”',
          'Depot main: picks “account”',
        ]),
      );
      expect(history?.versions[1]?.details).toEqual(['Depot main: picks “scratch”']);
      expect(history?.versions[2]?.details).toEqual([]);
      const stranger = await rig.root.store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 'stranger',
        email: 'stranger@example.com',
      });
      expect(await service().history(stranger, mission.mission.id)).toBeNull();
    });
  });

  describe('kept as long as the mission', () => {
    it('is immutable: no update, no delete while the mission exists', async () => {
      const db = rig.root.store.db;
      expect(() =>
        db
          .prepare("UPDATE mission_versions SET cause = 'edit' WHERE mission_id = ?")
          .run(mission.mission.id),
      ).toThrow(/immutable/);
      expect(() =>
        db.prepare('DELETE FROM mission_versions WHERE mission_id = ?').run(mission.mission.id),
      ).toThrow(/only with its mission/);
    });

    it('survives the audit’s retention purge', async () => {
      await rig.root.store.audit.purgeOlderThan('2999-01-01T00:00:00.000Z');
      expect(await versions()).toHaveLength(1);
    });

    it('goes with its mission row: the cascade takes them, and the trigger lets it', async () => {
      rig.root.store.db.prepare('DELETE FROM missions WHERE id = ?').run(mission.mission.id);
      expect(await versions()).toEqual([]);
    });
  });
});
