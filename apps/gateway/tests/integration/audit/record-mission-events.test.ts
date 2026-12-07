/**
 * The Record as the one log of Activity (spec §4.2 "Activity"; intent "Read
 * everything that happened in one place"): besides the calls and the changes a
 * person made, every event of a mission, each happening once — a request an
 * agent's call opened is that call's line, a request nobody answered is a
 * `request-expired` line of the gateway's schedule —; the kind "mission
 * events" and the filter of the calls with no label; and each reader sees what
 * the Record and the mission logs showed them together, nothing more.
 */
import { SCHEDULE_ACTOR_LABEL } from '@vaubaan/gateway-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AuditEntryView, AuditFilters, AuditViewer } from '../../../src/server/audit';
import type { MissionRecord } from '../../../src/server/store/types';
import { seedAccount } from '../../support/missions/testing';
import {
  issueMission,
  NO_FILTER,
  openAuditRig,
  PR,
  seedCall,
  userViewer,
  type OperatorRig,
} from './support';

const LONG_AGO = '2000-01-01T00:00:00.000Z';

describe('the Record, one log for every mission', () => {
  let rig: OperatorRig;
  let mission: MissionRecord;

  beforeEach(async () => {
    rig = await openAuditRig();
    mission = await issueMission(rig);
  });
  afterEach(async () => {
    await rig.root.close();
  });

  const record = async (
    viewer: AuditViewer,
    filters: Partial<AuditFilters> = {},
  ): Promise<readonly AuditEntryView[]> =>
    (await rig.root.audit.query.search(viewer, { ...NO_FILTER, ...filters })).entries;

  /** A call line as its decision and refusal, a change as its act. */
  const linesOf = (entries: readonly AuditEntryView[]) =>
    entries.map((e) => (e.kind === 'admin' ? e.act : `${e.decision}:${e.refusal_code ?? ''}`));

  /** Two pull requests spend the quota; the third is refused and opens a claim. */
  async function openClaim(): Promise<string> {
    for (let i = 0; i < 2; i++) await seedCall(rig, mission, { risks: [PR] });
    const claim = await seedCall(rig, mission, { risks: [PR] });
    if (claim.result.outcome !== 'refused' || !claim.result.request_id) {
      throw new Error('expected a claim');
    }
    return claim.result.request_id;
  }

  function overdue(requestId: string): void {
    rig.root.store.db
      .prepare('UPDATE requests SET expires_at = ? WHERE id = ?')
      .run(LONG_AGO, requestId);
  }

  it('lists a request that expires unanswered once, as a line of the gateway’s schedule under its mission', async () => {
    const id = await openClaim();
    overdue(id);
    expect(await rig.root.requests.service.sweep()).toBe(1);
    expect(await rig.root.requests.service.sweep()).toBe(0);

    const ada = userViewer(rig.seeded.ada);
    const lines = await record(ada, { missionId: mission.id });
    const expired = lines.filter((e) => e.kind === 'admin' && e.act === 'request-expired');
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({
      object: { type: 'request', id },
      actor: { label: SCHEDULE_ACTOR_LABEL },
      after: { mission_id: mission.id, risk_ids: [PR] },
    });
    // The request the call opened is the refused call's own line: no second line for it.
    expect(linesOf(lines).filter((line) => line.startsWith('refused:'))).toEqual([
      'refused:budget-exhausted',
    ]);
    // Newest first: the expiry comes after the call that opened the request.
    expect(linesOf(lines).indexOf('request-expired')).toBeLessThan(
      linesOf(lines).indexOf('refused:budget-exhausted'),
    );
  });

  it('a late answer that finds the request overdue leaves the same one line, and the sweep none more', async () => {
    const id = await openClaim();
    overdue(id);
    const late = await rig.root.requests.service.decideClaim(rig.seeded.ada, id, {
      resolution: 'refuse',
    });
    expect(late).toMatchObject({ ok: false, reason: 'not-open', state: 'expired' });
    expect(await rig.root.requests.service.sweep()).toBe(0);

    const lines = await record(userViewer(rig.seeded.ada), { missionId: mission.id });
    expect(linesOf(lines).filter((line) => line === 'request-expired')).toHaveLength(1);
    expect(linesOf(lines)).not.toContain('request-refused');
  });

  it('filters on the mission events: its own changes, and the calls that asked first or reached a limit', async () => {
    await openClaim();
    await rig.root.missions.service.rotate(rig.seeded.ada, mission.id);

    const ada = userViewer(rig.seeded.ada);
    const events = linesOf(await record(ada, { missionId: mission.id, kind: 'mission' }));
    expect(events).toContain('refused:budget-exhausted');
    expect(
      events.some((line) => line === 'mission-rotated' || line === 'mission-token-issued'),
    ).toBe(true);
    // Not an event: the allowed calls, and the creation of the mission.
    expect(events.filter((line) => line.startsWith('allowed:'))).toEqual([]);
    expect(events).not.toContain('mission-issued');
    // The whole Record of the mission holds them all, and more.
    const whole = linesOf(await record(ada, { missionId: mission.id }));
    expect(whole).toEqual(expect.arrayContaining([...events, 'allowed:', 'mission-issued']));
  });

  it('filters on the calls that carried no agent label; a label wins over it', async () => {
    await seedCall(rig, mission, { agentLabel: 'coder' });
    await seedCall(rig, mission);
    const ada = userViewer(rig.seeded.ada);
    const unlabelled = await record(ada, { missionId: mission.id, unlabelled: true });
    expect(unlabelled.map((e) => (e.kind === 'call' ? e.agent_label : e.act))).toEqual([null]);
    const coder = await record(ada, { missionId: mission.id, agentLabel: 'coder' });
    expect(coder.map((e) => (e.kind === 'call' ? e.agent_label : e.act))).toEqual(['coder']);
  });

  it('a current teammate reads the mission’s events; another person and a removed teammate read none', async () => {
    const { ada, bob } = rig.seeded;
    const id = await openClaim();
    overdue(id);
    await rig.root.requests.service.sweep();
    const asBob = () => record(userViewer(bob), { kind: 'mission' });
    expect(await asBob()).toEqual([]);
    expect(await record(userViewer(bob), { missionId: mission.id })).toEqual([]);

    expect((await rig.root.missions.team.addMember(ada, mission.id, { email: bob.email })).ok).toBe(
      true,
    );
    expect(linesOf(await asBob())).toEqual(
      expect.arrayContaining(['request-expired', 'refused:budget-exhausted']),
    );
    await rig.root.missions.team.removeMember(ada, mission.id, bob.id);
    expect(await asBob()).toEqual([]);
  });

  it('an administrator reads every mission’s events', async () => {
    const id = await openClaim();
    overdue(id);
    await rig.root.requests.service.sweep();
    expect(linesOf(await record(userViewer(rig.operator, true), { kind: 'mission' }))).toEqual(
      expect.arrayContaining(['request-expired', 'refused:budget-exhausted']),
    );
  });

  it('the owner of an account reads the calls through it, not the events of the mission that carries it', async () => {
    const bobs = await seedAccount(rig.root.store, {
      service: 'github',
      owner: { kind: 'user', id: rig.seeded.bob.id },
      displayName: 'bob-org',
      resources: [],
    });
    await seedCall(rig, mission, { accountId: bobs.account.id, resourceRef: 'bob/app' });
    await rig.root.missions.service.rotate(rig.seeded.ada, mission.id);
    expect(linesOf(await record(userViewer(rig.seeded.bob)))).toEqual(['allowed:']);
  });
});
