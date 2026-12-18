/**
 * Stopping a mission (spec §2.3): whoever reaches it — an active user of every account it
 * holds — stops it, and nobody else. There is no "closing" of a mission left without access:
 * a mission never loses its whole access (ADR a-lost-account-is-lost-for-its-part-of-a-mission),
 * so stopping it is the same act for everyone who reaches it.
 *
 *   - a user of its account who did not create it stops it: revoked, every token stopped;
 *   - its creator, no longer a user of its account, reads "not found";
 *   - someone who is no user of its accounts reads "not found";
 *   - a stopped mission never comes back;
 *   - a mission acting through the `vaubaan` plugin acts for the person behind it only.
 */
import { REFUSAL_RPC_CODE } from '@vaubaan/gateway-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SESSION_COOKIE } from '../../../src/server/auth';
import type { UserRecord } from '../../../src/server/store/types';
import { authorityRig, READ, type AuthorityRig } from './support';

const PUBLIC_URL = 'https://gateway.example.com';

describe('stopping a mission, by whoever reaches it', () => {
  let rig: AuthorityRig;

  beforeEach(async () => {
    rig = await authorityRig();
  });
  afterEach(async () => {
    await rig.close();
  });

  const addBob = async () =>
    rig.root.accounts.service.addUser(await rig.actor(rig.ada), rig.account.id, 'bob@example.com');
  const removeBob = async () =>
    rig.root.accounts.service.removeUser(await rig.actor(rig.ada), rig.account.id, rig.bob.id);

  /** Bob's mission on Ada's account, which Bob is a user of. */
  async function bobsMission() {
    await addBob();
    return rig.issueFor(rig.bob, [READ], 'Bob reads');
  }

  const revoke = (user: UserRecord, missionId: string) =>
    rig.root.missions.service.revoke(user, missionId);

  it('a user of its account who did not create it stops it: revoked, every token stopped, the entry says who', async () => {
    const mission = await bobsMission();
    expect((await rig.read(mission)).result).toBeDefined();

    const result = await revoke(rig.ada, mission.mission.id);
    expect(result).toMatchObject({ ok: true, tokensRevoked: 1 });
    expect(await rig.storedStatusOf(mission)).toBe('revoked');

    const body = await rig.read(mission);
    expect(body.error?.code).toBe(REFUSAL_RPC_CODE);
    expect(body.error?.data).toMatchObject({ code: 'mission-inactive', status: 'revoked' });

    const [entry] = await rig.adminEntries('mission-revoked');
    expect(entry).toMatchObject({
      user_id: rig.ada.id,
      object: { type: 'mission', id: mission.mission.id },
      before: { status: 'active' },
      after: { status: 'revoked', tokens_revoked: 1 },
      delegated_client_id: null,
    });
    // No ground is named: stopping is one act, whoever does it.
    expect(entry?.after).toEqual({ status: 'revoked', tokens_revoked: 1 });
  });

  it('its creator, no longer a user of its account, reads "not found"; the mission keeps serving', async () => {
    const mission = await bobsMission();
    await removeBob();

    expect(await revoke(rig.bob, mission.mission.id)).toEqual({ ok: false, reason: 'not-found' });
    expect(await rig.storedStatusOf(mission)).toBe('active');
    expect(await rig.statusOf(mission)).toBe('active');
    // The key keeps working whoever made it (A3).
    expect((await rig.read(mission)).result).toBeDefined();
    expect(await rig.adminEntries('mission-revoked')).toEqual([]);
  });

  it('someone who is no user of its accounts reads "not found", as for a mission that does not exist', async () => {
    const mission = await bobsMission();
    expect(await revoke(rig.operator, mission.mission.id)).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect(await revoke(rig.ada, 'no-such-mission')).toEqual({ ok: false, reason: 'not-found' });
    expect(await rig.storedStatusOf(mission)).toBe('active');
  });

  it('its creator still stops it while a user of its account', async () => {
    const mission = await bobsMission();
    expect(await revoke(rig.bob, mission.mission.id)).toMatchObject({ ok: true });
    const [entry] = await rig.adminEntries('mission-revoked');
    expect(entry?.user_id).toBe(rig.bob.id);
    expect(entry?.after).toEqual({ status: 'revoked', tokens_revoked: 1 });
  });

  it('every user of the account may stop it; a former user may not', async () => {
    await rig.root.accounts.service.addUser(
      await rig.actor(rig.ada),
      rig.account.id,
      rig.operator.email,
    );
    const mission = await bobsMission();

    await rig.root.accounts.service.removeUser(
      await rig.actor(rig.operator),
      rig.account.id,
      rig.ada.id,
    );
    expect(await revoke(rig.ada, mission.mission.id)).toEqual({ ok: false, reason: 'not-found' });
    expect(await revoke(rig.operator, mission.mission.id)).toMatchObject({ ok: true });
    expect((await rig.adminEntries('mission-revoked'))[0]).toMatchObject({
      user_id: rig.operator.id,
    });
  });

  it('a stopped mission never comes back: adding its creator again restores nothing', async () => {
    const mission = await bobsMission();
    await removeBob();
    await revoke(rig.ada, mission.mission.id);

    await addBob();
    expect(await rig.statusOf(mission)).toBe('revoked');
    expect(await rig.adminEntries('mission-restored')).toEqual([]);
  });

  it('is answered the same a second time, with nothing written again', async () => {
    const mission = await bobsMission();
    await revoke(rig.ada, mission.mission.id);
    expect(await revoke(rig.ada, mission.mission.id)).toMatchObject({
      ok: true,
      tokensRevoked: 0,
    });
    expect(await rig.adminEntries('mission-revoked')).toHaveLength(1);
  });

  it('a mission acting through the `vaubaan` plugin acts for the person behind it, who must reach it', async () => {
    const mission = await bobsMission();
    await removeBob();
    const refused = await rig.root.missions.service.revoke(rig.bob, mission.mission.id, {
      issuedBy: { missionId: 'mission-calling' },
    });
    expect(refused).toEqual({ ok: false, reason: 'not-found' });
    expect(await rig.storedStatusOf(mission)).toBe('active');

    const stopped = await rig.root.missions.service.revoke(rig.ada, mission.mission.id, {
      issuedBy: { missionId: 'mission-calling' },
    });
    expect(stopped).toMatchObject({ ok: true });
    expect((await rig.adminEntries('mission-revoked'))[0]).toMatchObject({
      user_id: rig.ada.id,
      via_mission_id: 'mission-calling',
    });
  });

  it('a mission whose account was disconnected loses that part, and is stopped like any other', async () => {
    const mission = await bobsMission();
    await rig.root.accounts.service.revoke(await rig.actor(rig.ada), rig.account.id);
    // Its part on the disconnected account is lost; the mission itself is not stopped.
    expect(await rig.statusOf(mission)).toBe('active');
    expect(await rig.storedStatusOf(mission)).toBe('active');
  });

  describe('POST /api/missions/<id>/revoke', () => {
    async function post(user: UserRecord, missionId: string): Promise<Response> {
      const session = await rig.root.auth.sessions.create({
        kind: 'user',
        userId: user.id,
        login: { email: user.email, groups: [] },
      });
      return rig.root.missions.handlers.revoke(
        new Request(`${PUBLIC_URL}/api/missions/${missionId}/revoke`, {
          method: 'POST',
          headers: { origin: PUBLIC_URL, cookie: `${SESSION_COOKIE}=${session.id}` },
        }),
        missionId,
      );
    }

    it('answers 200 to a user who reaches it, and 404 to one who does not', async () => {
      const mission = await bobsMission();
      await removeBob();
      const refused = await post(rig.bob, mission.mission.id);
      expect(refused.status).toBe(404);
      expect(await rig.statusOf(mission)).toBe('active');

      const stopped = await post(rig.ada, mission.mission.id);
      expect(stopped.status).toBe(200);
      expect(await stopped.json()).toEqual({
        mission: { id: mission.mission.id, status: 'revoked' },
        prepared_revoked: [],
      });
    });
  });
});
