/**
 * What a platform management mission may do, through the `vaubaan` plugin, to the missions of
 * its user that it did NOT prepare — rename, edit, revoke: nothing, `mission-not-issued-here`
 * (lot 1) — and how far an edit may push a mission's end: no further than the calling
 * mission's, as at issuance. vaubaan-plugin.test.ts pins the acts on missions the calling
 * mission prepared and rotation's own `mission-not-issued-here`.
 *
 * Expected to change on purpose:
 *   - lot 6: `missions.expires_at` is removed, and with it `outlives-calling-mission`.
 */
import type { VaubaanRefusal } from '@vaubaan/plugin-vaubaan';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { EditedMissionAnswer, IssuedMissionAnswer } from '../../../src/server/vaubaan';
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

describe('vaubaan plugin — acts on missions the calling mission did not prepare', () => {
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

  it('refuses to rename a mission another platform mission prepared, and the human’s own', async () => {
    const bySecond = await issue(second, draftOn(github, ['code']));
    const human = await humanMission();
    for (const missionId of [bySecond.mission.mission_id, human.mission.id]) {
      const before = (await rig.root.store.missions.getById(missionId))?.name;
      const renamed = await first.call<Refused>('rename_mission', {
        mission_id: missionId,
        name: 'Renamed by the first agent',
      });
      expect(renamed.data.error, missionId).toMatchObject({
        code: 'mission-not-issued-here',
        mission_id: missionId,
      });
      expect(renamed.data.error.hint).toContain('web interface');
      expect((await rig.root.store.missions.getById(missionId))?.name).toBe(before);
      expect(await rig.root.store.missionVersions.list(missionId)).toHaveLength(1);
    }
  });

  it('refuses to edit a mission another platform mission prepared, and the human’s own', async () => {
    const bySecond = await issue(second, draftOn(github, ['code']));
    const human = await humanMission();
    for (const missionId of [bySecond.mission.mission_id, human.mission.id]) {
      const edited = await first.call<Refused>('edit_mission', {
        ...draftOn(github, ['code', 'infra']),
        mission_id: missionId,
      });
      expect(edited.data.error, missionId).toMatchObject({
        code: 'mission-not-issued-here',
        mission_id: missionId,
      });
      const entries = (await rig.adminEntries('mission-changed')).filter(
        (e) => e.object.id === missionId,
      );
      expect(entries).toEqual([]);
    }
  });

  it('refuses to rename or edit a sibling platform mission of the same user', async () => {
    const renamed = await first.call<Refused>('rename_mission', {
      mission_id: second.missionId,
      name: 'Renamed by its sibling',
    });
    expect(renamed.data.error.code).toBe('mission-not-issued-here');
    expect((await rig.root.store.missions.getById(second.missionId))?.name).not.toBe(
      'Renamed by its sibling',
    );
    const view = await rig.root.missions.service.editView(rig.seeded.ada, second.missionId);
    const edited = await first.call<Refused>('edit_mission', {
      ...(view!.draft as unknown as Record<string, unknown>),
      mission_id: second.missionId,
    });
    expect(edited.data.error.code).toBe('mission-not-issued-here');
  });

  it('refuses to revoke a mission another platform mission prepared, and that platform mission itself', async () => {
    const bySecond = await issue(second, draftOn(github, ['code']));
    const revoked = await first.call<Refused>('revoke_mission', {
      mission_id: bySecond.mission.mission_id,
    });
    expect(revoked.data.error).toMatchObject({
      code: 'mission-not-issued-here',
      mission_id: bySecond.mission.mission_id,
    });
    expect(await executionSays(bySecond.token.secret)).toBe('ok');

    const sibling = await first.call<Refused>('revoke_mission', { mission_id: second.missionId });
    expect(sibling.data.error.code).toBe('mission-not-issued-here');
    expect(await executionSays(second.token)).toBe('ok');
    expect(await rig.adminEntries('mission-revoked')).toEqual([]);
  });

  it('refuses to issue or edit a mission that outlives the calling mission (lot 6 removes both)', async () => {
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

    // A mission it prepared within its own end is not edited past it, nor made endless…
    const within = await issue(first, draftOn(github, ['code'], { expires_at: callerEnd }));
    for (const expires_at of [beyond, null]) {
      const edited = await first.call<Refused>('edit_mission', {
        ...draftOn(github, ['code'], { expires_at }),
        mission_id: within.mission.mission_id,
      });
      expect(edited.data.error).toMatchObject({
        code: 'outlives-calling-mission',
        mission_id: first.missionId,
        expires_at: callerEnd,
      });
    }
    expect(
      Date.parse(
        (await rig.root.store.missions.getById(within.mission.mission_id))?.expiresAt ?? '',
      ),
    ).toBe(Date.parse(callerEnd));
    // …and is edited within it.
    const earlier = inDays(3);
    const edited = await first.call<EditedMissionAnswer>('edit_mission', {
      ...draftOn(github, ['code'], { expires_at: earlier }),
      mission_id: within.mission.mission_id,
    });
    expect(edited.isError).toBe(false);
  });

  it('stopping a platform mission with what it prepared stops those too, each entry naming it', async () => {
    const child = await issue(first, draftOn(github, ['code']));
    const other = await issue(first, draftOn(github, ['code']));
    const bySecond = await issue(second, draftOn(github, ['code']));
    // One already stopped is neither counted nor stopped again.
    await rig.root.missions.service.revoke(rig.seeded.ada, other.mission.mission_id);
    const team = await rig.root.missions.tokens.tokens(rig.seeded.ada, first.missionId);
    expect(team?.prepared_active).toBe(1);

    const revoked = await rig.root.missions.service.revoke(rig.seeded.ada, first.missionId, {
      prepared: true,
    });
    expect(revoked).toMatchObject({ ok: true, preparedRevoked: [child.mission.mission_id] });
    expect(await executionSays(first.token)).toBe('mission-inactive');
    expect(await executionSays(child.token.secret)).toBe('mission-inactive');
    // What the sibling prepared, and the sibling, keep serving.
    expect(await executionSays(bySecond.token.secret)).toBe('ok');
    expect(await executionSays(second.token)).toBe('ok');

    const entries = await rig.adminEntries('mission-revoked');
    expect(entries.find((e) => e.object.id === child.mission.mission_id)?.after).toMatchObject({
      status: 'revoked',
      revoked_with: first.missionId,
    });
    expect(entries.find((e) => e.object.id === first.missionId)?.after).not.toHaveProperty(
      'revoked_with',
    );
  });

  it('a member reads no prepared missions to stop: only the creator stops a mission', async () => {
    await issue(first, draftOn(github, ['code']));
    expect(await rig.root.missions.service.preparedOpen(rig.seeded.bob, first.missionId)).toEqual(
      [],
    );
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
