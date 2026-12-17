/**
 * Characterization of today's behaviour: what a platform management mission may do, through
 * the `vaubaan` plugin, to the missions of its user that it did NOT prepare — rename, edit,
 * revoke — and how far an edit may push a mission's end. vaubaan-plugin.test.ts already pins
 * the acts on missions the calling mission prepared, rotation's `mission-not-issued-here`,
 * and the revocation of the human's own mission; this file pins the rest.
 *
 * These assertions describe the code as it is, not the target. The refactor lots are
 * expected to change some of them on purpose:
 *
 *   - lot 1: `edit_mission`, `rename_mission` and `revoke_mission` refuse a mission the
 *     calling mission did not prepare (`#editable` in acts.ts checks only that the user is
 *     the creator, never `issuedByMissionId`; `revokeMission` checks neither: only
 *     `rotateMissionToken` refuses `mission-not-issued-here`); every "the hole" assertion
 *     below then flips to a refusal, and revoking a mission offers to revoke what it prepared;
 *   - lot 6: `missions.expires_at` is removed, and with it `outlives-calling-mission` and
 *     the edit that sets an end beyond the calling mission's.
 */
import type { VaubaanRefusal } from '@vaubaan/plugin-vaubaan';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type {
  EditedMissionAnswer,
  IssuedMissionAnswer,
  RenamedMissionAnswer,
  RevokedMissionAnswer,
} from '../../../src/server/vaubaan';
import {
  ADA,
  bearer,
  draftOn,
  EXECUTION_URL,
  openVaubaanRig,
  toolsList,
  type Agent,
  type VaubaanRig,
} from './support';

type Refused = { readonly error: VaubaanRefusal };

const DAY_MS = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

describe('vaubaan plugin — acts on missions the calling mission did not prepare, as they behave today', () => {
  let rig: VaubaanRig;
  let github: string;
  /** Two platform missions of Ada on her one Vaubaan account. */
  let first: Agent;
  let second: Agent;

  beforeEach(async () => {
    rig = await openVaubaanRig();
    github = rig.seeded.github.account.id;
    first = await rig.agentOf(ADA);
    second = await rig.agentOf(ADA);
  });
  afterEach(async () => {
    await first.close().catch(() => undefined);
    await second.close().catch(() => undefined);
    await rig.close();
  });

  async function executionSays(token: string): Promise<string> {
    const response = await toolsList(rig, EXECUTION_URL, bearer(token));
    if (response.status !== 200) return `http-${response.status}`;
    const body = (await response.json()) as { error?: { data?: { code?: string } } };
    return body.error?.data?.code ?? 'ok';
  }

  async function issue(agent: Agent, draft: Record<string, unknown>) {
    const answer = await agent.call<IssuedMissionAnswer>('issue_mission', draft);
    if (answer.isError) throw new Error(`issue refused: ${answer.text}`);
    return answer.data;
  }

  /** Ada's own mission, issued in the web interface: prepared by no mission. */
  async function humanMission(overrides: Record<string, unknown> = {}) {
    const issued = await rig.root.missions.service.issue(
      rig.seeded.ada,
      draftOn(github, ['code'], overrides) as never,
    );
    if (!issued.ok) throw new Error('the human issuance was refused');
    return issued;
  }

  /** Ada sets the end of one of her missions in the web interface. */
  async function setEnd(missionId: string, expiresAt: string) {
    const view = await rig.root.missions.service.editView(rig.seeded.ada, missionId);
    if (!view) throw new Error('no edit view');
    const edited = await rig.root.missions.service.edit(rig.seeded.ada, missionId, {
      draft: { ...view.draft, expires_at: expiresAt },
      revision: view.revision,
    });
    if (!edited.ok) throw new Error(`the human edit was refused: ${JSON.stringify(edited)}`);
  }

  it('renames a mission another platform mission prepared, and the human’s own (the hole lot 1 closes)', async () => {
    const bySecond = await issue(second, draftOn(github, ['code']));
    const human = await humanMission();
    for (const [missionId, name] of [
      [bySecond.mission.mission_id, 'Renamed by the first agent'],
      [human.mission.id, 'Also renamed by the first agent'],
    ] as const) {
      const renamed = await first.call<RenamedMissionAnswer>('rename_mission', {
        mission_id: missionId,
        name,
      });
      // Lot 1: `mission-not-issued-here`, and nothing written.
      expect(renamed.isError, missionId).toBe(false);
      expect(renamed.data).toEqual({ mission_id: missionId, name, renamed: true });
      const record = await rig.root.store.missions.getById(missionId);
      expect(record?.name).toBe(name);
      // Who prepared it is unchanged: the rename is authored by the first agent all the same.
      const [version] = await rig.root.store.missionVersions.list(missionId);
      expect(version).toMatchObject({
        cause: 'edit',
        author: { kind: 'mission', missionId: first.missionId },
      });
    }
    expect(
      (await rig.root.store.missions.getById(bySecond.mission.mission_id))?.issuedByMissionId,
    ).toBe(second.missionId);
    expect((await rig.root.store.missions.getById(human.mission.id))?.issuedByMissionId).toBeNull();
  });

  it('edits the labels of a mission another platform mission prepared, and of the human’s own (the hole lot 1 closes)', async () => {
    const bySecond = await issue(second, draftOn(github, ['code']));
    const human = await humanMission();
    for (const missionId of [bySecond.mission.mission_id, human.mission.id]) {
      const edited = await first.call<EditedMissionAnswer>('edit_mission', {
        ...draftOn(github, ['code', 'infra']),
        mission_id: missionId,
      });
      // Lot 1: `mission-not-issued-here`, and no version written.
      expect(edited.isError, missionId).toBe(false);
      expect(edited.data).toMatchObject({ mission_id: missionId, changed: true });
      const entries = (await rig.adminEntries('mission-changed')).filter(
        (e) => e.object.id === missionId,
      );
      expect(entries).toMatchObject([{ via_mission_id: first.missionId }]);
    }
  });

  it('renames another platform mission of the same user, which an edit could not touch (it carries the Vaubaan account)', async () => {
    const renamed = await first.call<RenamedMissionAnswer>('rename_mission', {
      mission_id: second.missionId,
      name: 'Renamed by its sibling',
    });
    expect(renamed.isError).toBe(false);
    expect((await rig.root.store.missions.getById(second.missionId))?.name).toBe(
      'Renamed by its sibling',
    );
    // The edit of the same mission stops at the Vaubaan account its draft carries.
    const view = await rig.root.missions.service.editView(rig.seeded.ada, second.missionId);
    const edited = await first.call<Refused>('edit_mission', {
      ...(view!.draft as unknown as Record<string, unknown>),
      mission_id: second.missionId,
    });
    expect(edited.data.error.code).toBe('vaubaan-account-not-allowed');
  });

  it('revokes a mission another platform mission prepared, and that platform mission itself: no `mission-not-issued-here` on revoke', async () => {
    const bySecond = await issue(second, draftOn(github, ['code']));
    const revoked = await first.call<RevokedMissionAnswer>('revoke_mission', {
      mission_id: bySecond.mission.mission_id,
    });
    expect(revoked.isError).toBe(false);
    expect(revoked.data).toMatchObject({ state: 'revoked', already_revoked: false });
    expect(await executionSays(bySecond.token.secret)).toBe('mission-inactive');

    const sibling = await first.call<RevokedMissionAnswer>('revoke_mission', {
      mission_id: second.missionId,
    });
    expect(sibling.isError).toBe(false);
    expect(sibling.data).toMatchObject({ state: 'revoked', already_revoked: false });
    expect(await executionSays(second.token)).toBe('mission-inactive');
    expect(await executionSays(first.token)).toBe('ok');
  });

  it('refuses to issue a mission that outlives the calling mission, but lets an edit set that same end (lot 6 removes both)', async () => {
    const callerEnd = inDays(7);
    await setEnd(first.missionId, callerEnd);
    const beyond = inDays(30);

    const refused = await first.call<Refused>(
      'issue_mission',
      draftOn(github, ['code'], { expires_at: beyond }),
    );
    expect(refused.data.error).toMatchObject({
      code: 'outlives-calling-mission',
      mission_id: first.missionId,
    });
    // Nor with no end at all.
    const endless = await first.call<Refused>('issue_mission', draftOn(github, ['code']));
    expect(endless.data.error.code).toBe('outlives-calling-mission');

    // A mission it prepared within its own end…
    const within = await issue(first, draftOn(github, ['code'], { expires_at: callerEnd }));
    // …is edited past it, and the human's endless mission is edited too: no bound on the edit.
    const edited = await first.call<EditedMissionAnswer>('edit_mission', {
      ...draftOn(github, ['code'], { expires_at: beyond }),
      mission_id: within.mission.mission_id,
    });
    expect(edited.isError).toBe(false);
    expect(
      Date.parse(
        (await rig.root.store.missions.getById(within.mission.mission_id))?.expiresAt ?? '',
      ),
    ).toBe(Date.parse(beyond));
    const human = await humanMission();
    const lifted = await first.call<EditedMissionAnswer>('edit_mission', {
      ...draftOn(github, ['code'], { name: 'Endless', expires_at: null }),
      mission_id: human.mission.id,
    });
    expect(lifted.isError).toBe(false);
    expect((await rig.root.store.missions.getById(human.mission.id))?.expiresAt).toBeNull();
  });

  it('revoking a platform mission leaves the missions it prepared active, their keys serving', async () => {
    const child = await issue(first, draftOn(github, ['code']));
    const revoked = await rig.root.missions.service.revoke(rig.seeded.ada, first.missionId);
    expect(revoked.ok).toBe(true);
    expect(await executionSays(first.token)).toBe('mission-inactive');

    const record = await rig.root.store.missions.getById(child.mission.mission_id);
    expect(record).toMatchObject({ status: 'active', issuedByMissionId: first.missionId });
    expect(await executionSays(child.token.secret)).toBe('ok');
    expect((await rig.adminEntries('mission-revoked')).map((e) => e.object.id)).toEqual([
      first.missionId,
    ]);
  });
});
