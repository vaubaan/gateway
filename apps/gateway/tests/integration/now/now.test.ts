/**
 * The read models of the home and of "Waiting for you" over the real root
 * (handbook web-app; handbook requests):
 *
 *   - `RequestService.waiting` / `answered` and the `asker` of a view — who asked,
 *     with what, what is left — for the users of the account and nobody else;
 *   - `readNow` — what waits, what runs, what stopped, the counts, the first run;
 *   - `readSetup` — the checklist of an administrator.
 *
 * Read-only: nothing here writes, and none of it opens the arguments of a call.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { letReach } from '../../support/missions/reach';

import { nowDepsOf, readNow, readSetup, setupDepsOf, type NowView } from '../../../src/server/now';
import type { MissionRecord, UserRecord } from '../../../src/server/store/types';
import {
  ARGUMENT_MARKER,
  githubDraft,
  issueMission,
  MERGE,
  openAuditRig,
  PR,
  seedCall,
  seedDayOfWork,
  type OperatorRig,
} from '../audit/support';

const HOUR_MS = 3_600_000;

describe('the home and the inbox: read models', () => {
  let rig: OperatorRig;
  let ada: UserRecord;
  let bob: UserRecord;

  beforeEach(async () => {
    rig = await openAuditRig();
    ({ ada, bob } = rig.seeded);
  });
  afterEach(async () => {
    await rig.root.close();
  });

  const now = (user: UserRecord): Promise<NowView> => readNow(nowDepsOf(rig.root), { user });

  /** Bob becomes a user of every account of the mission: he reaches it. */
  async function withBobReaching(mission: MissionRecord): Promise<void> {
    await letReach(rig.root.store, mission.id, bob.id);
  }

  describe('RequestService.waiting', () => {
    it('names who asked — the holder of the key, and the label of the agent — and what is left', async () => {
      const mission = await issueMission(rig);
      await withBobReaching(mission);
      const bobsKey = { token_id: 'bobs-key', holder: 'Bob laptop' } as const;
      const pr = { tool: 'github__create_pull_request', risks: [PR] } as const;
      await seedCall(rig, mission, pr);
      await seedCall(rig, mission, pr);
      const refused = await seedCall(rig, mission, { ...pr, token: bobsKey, agentLabel: 'codex' });
      // A replay while the request is open is refused again and points to the same request.
      await seedCall(rig, mission, { ...pr, token: bobsKey, agentLabel: 'codex' });
      if (refused.result.outcome !== 'refused') throw new Error('expected a refusal');

      const [item, ...others] = await rig.root.requests.service.waiting(ada);
      expect(others).toEqual([]);
      expect(item?.request).toMatchObject({
        id: refused.result.request_id,
        sort: 'reset-counter',
        state: 'open',
        mission: { id: mission.id, name: mission.name },
      });
      expect(item?.asker).toEqual({
        // The name of the key, as the event stores it.
        holder: 'Bob laptop',
        agent_label: 'codex',
        tool: 'github__create_pull_request',
        refused_calls: 2,
      });
      expect(item?.budget).toHaveLength(1);
      expect(item?.budget[0]).toMatchObject({ risk_id: PR, quota: 2, consumed: 2, remaining: 0 });
      // A mission has no period of its own; the request's right restarts each day.
      expect(item?.period_seconds).toBeNull();
      expect(lengthOf(item?.period)).toBe(86_400);
    });

    it('a machine key is named by its name, and an approval lists every permission it covers', async () => {
      const mission = await issueMission(rig);
      const ci = { token_id: 'ci-key', holder: 'nightly' } as const;
      await seedCall(rig, mission, {
        tool: 'github__merge_pull_request',
        risks: [MERGE],
        args: { pull_number: 12, note: ARGUMENT_MARKER },
        token: ci,
      });
      const [item] = await rig.root.requests.service.waiting(ada);
      expect(item?.request.sort).toBe('approve-call');
      expect(item?.asker).toMatchObject({
        holder: 'nightly',
        agent_label: null,
        tool: 'github__merge_pull_request',
      });
      expect(item?.budget.map((line) => [line.risk_id, line.remaining])).toEqual([[MERGE, 2]]);
      // The list never carries the arguments of a call.
      expect(JSON.stringify(item)).not.toContain(ARGUMENT_MARKER);
      // What a page heads the request with: what the tool does, in the plugin's words,
      // and the resource the refused call resolved to — read from its audit entry.
      expect(item?.request.call).toEqual({
        tool: 'github__merge_pull_request',
        title: 'Merge a pull request',
        resource: 'acme/app',
        // The seeded entry is written without the writer that names it (migration 0084).
        resource_name: null,
      });
      const view = await rig.root.requests.service.view(ada, item?.request.id ?? '');
      expect(view.outcome === 'ok' && view.view.request.call).toEqual(item?.request.call);
      // The inbox of the mission page reads the same head.
      const [listed] = await rig.root.requests.service.inbox(ada);
      expect(listed?.call).toEqual(item?.request.call);
    });

    it('a limit that was reached is about a permission, not a call: it has no call to head it', async () => {
      const mission = await issueMission(rig);
      const pr = { tool: 'github__create_pull_request', risks: [PR] } as const;
      for (let i = 0; i < 3; i++) await seedCall(rig, mission, pr);
      const [item] = await rig.root.requests.service.waiting(ada);
      expect(item?.request).toMatchObject({ sort: 'reset-counter', call: null });
    });

    it('is the users’ of the account: Bob reads it too, once one; an administrator gets nothing', async () => {
      const day = await seedDayOfWork(rig);
      const mission = await rig.root.store.missions.getById(day.mission_id);
      if (!mission) throw new Error('no mission');
      expect(await rig.root.requests.service.waiting(bob)).toEqual([]);
      await withBobReaching(mission);
      expect(await rig.root.requests.service.waiting(ada)).toHaveLength(2);
      // Users of an account are all equal: Bob, now one, answers its requests as Ada does.
      expect(await rig.root.requests.service.waiting(bob)).toHaveLength(2);
      expect(await rig.root.requests.service.waiting(rig.operator)).toEqual([]);
    });

    it('the view of one request names the asker too', async () => {
      const day = await seedDayOfWork(rig);
      const claim = await rig.root.requests.service.view(ada, day.claim_id);
      const approval = await rig.root.requests.service.view(ada, day.approval_id);
      if (claim.outcome !== 'ok' || approval.outcome !== 'ok') throw new Error('expected views');
      expect(claim.view.asker).toMatchObject({
        holder: `key of ${ada.email}`,
        agent_label: 'coder',
        tool: 'github__create_pull_request',
        refused_calls: 1,
      });
      expect(approval.view.asker).toMatchObject({
        holder: `key of ${ada.email}`,
        agent_label: 'coder',
      });
      expect(claim.view.mission.period_seconds).toBeNull();
      if (claim.view.sort !== 'reset-counter') throw new Error('expected the claim view');
      expect(lengthOf(claim.view.period)).toBe(86_400);
    });
  });

  describe('RequestService.answered', () => {
    it('lists what the creator answered since an instant, and nothing still open', async () => {
      const day = await seedDayOfWork(rig);
      const { service } = rig.root.requests;
      const since = new Date(Date.now() - HOUR_MS);
      expect(await service.answered(ada, since)).toEqual([]);

      await service.decide(ada, day.claim_id, { resolution: 'refuse' });
      await service.decide(ada, day.approval_id, { resolution: 'grant' });
      const answered = await service.answered(ada, since);
      expect(answered.map((request) => `${request.id} ${request.state}`).sort()).toEqual(
        [`${day.approval_id} granted`, `${day.claim_id} refused`].sort(),
      );
      // Not before the instant asked for, and never someone else's.
      expect(await service.answered(ada, new Date(Date.now() + HOUR_MS))).toEqual([]);
      expect(await service.answered(bob, since)).toEqual([]);
    });
  });

  describe('readNow', () => {
    it('a person who created nothing is on their first run, with what they were given', async () => {
      const view = await now(bob);
      expect(view.first_run).toBe(true);
      expect(view).toMatchObject({ waiting: [], running: [], stopped: [] });
      expect(view.totals).toEqual({
        missions: 0,
        stopped: 0,
        calls_last_day: 0,
        refused_last_hour: 0,
        accounts: 0,
        accounts_to_reconnect: 0,
      });

      // Ada owns the four seeded accounts and has no mission yet either.
      const adas = await now(ada);
      expect(adas.first_run).toBe(true);
      expect(adas.totals.accounts).toBe(4);
    });

    it('lists what waits, what runs with its keys and its nearest limit, and counts the calls', async () => {
      const day = await seedDayOfWork(rig);
      const quiet = await issueMission(rig, ada, githubDraft(rig, { name: 'Quiet mission' }));
      const view = await now(ada);

      expect(view.first_run).toBe(false);
      expect(view.waiting.map((item) => item.request.id).sort()).toEqual(
        [day.claim_id, day.approval_id].sort(),
      );
      // The mission that was called comes first; the one nobody called yet after it.
      expect(view.running.map((mission) => mission.name)).toEqual([
        'A day of work',
        'Quiet mission',
      ]);
      const [busy, idle] = view.running;
      expect(busy).toMatchObject({
        id: day.mission_id,
        creator: null,
        services: ['GitHub'],
        holders: [{ label: `key of ${ada.email}` }],
        issued_via: null,
        // Two pull requests of two: the permission at its limit is the nearest one.
        nearest: { risk_id: PR, used: 2, limit: 2 },
        limits_reached: 1,
        open_requests: 2,
        calls_last_day: 6,
      });
      expect(busy?.last_activity_at).not.toBeNull();
      expect(idle).toMatchObject({
        id: quiet.id,
        // Nothing used: no permission is near its limit.
        nearest: { used: 0 },
        limits_reached: 0,
        open_requests: 0,
        last_activity_at: null,
        calls_last_day: 0,
      });
      expect(view.totals).toMatchObject({
        missions: 2,
        stopped: 0,
        calls_last_day: 6,
        refused_last_hour: 2,
        accounts: 4,
      });
      // Nothing of a call's arguments reaches the home.
      expect(JSON.stringify(view)).not.toContain(ARGUMENT_MARKER);
    });

    it('a calls count is the last 24 hours and a refusal count the last hour', async () => {
      const mission = await issueMission(rig);
      const at = (hoursAgo: number): Date => new Date(Date.now() - hoursAgo * HOUR_MS);
      const pr = { tool: 'github__create_pull_request', risks: [PR] } as const;
      await seedCall(rig, mission, { now: at(30) });
      await seedCall(rig, mission, { ...pr, now: at(5) });
      await seedCall(rig, mission, { ...pr, now: at(4) });
      // Refused three hours ago: counted in the day, not in the hour.
      const refused = await seedCall(rig, mission, { ...pr, now: at(3) });
      expect(refused.result.outcome).toBe('refused');
      const view = await now(ada);
      expect(view.totals).toMatchObject({ calls_last_day: 3, refused_last_hour: 0 });
    });

    it('a user who reaches a mission another person created sees it, that it waits, and its keys by name', async () => {
      const day = await seedDayOfWork(rig);
      const mission = await rig.root.store.missions.getById(day.mission_id);
      if (!mission) throw new Error('no mission');
      await withBobReaching(mission);

      const view = await now(bob);
      // Bob reaches a mission: his home no longer starts with the steps.
      expect(view.first_run).toBe(false);
      expect(view.running).toHaveLength(1);
      expect(view.running[0]).toMatchObject({
        creator: 'Ada',
        open_requests: 2,
        holders: [{ label: `key of ${ada.email}` }],
      });

      const generated = await rig.root.missions.tokens.createToken(
        bob,
        day.mission_id,
        'Bob laptop',
      );
      expect(generated.ok).toBe(true);
      const after = await now(bob);
      // Oldest first.
      expect(after.running[0]?.holders.map((holder) => holder.label)).toEqual([
        `key of ${ada.email}`,
        'Bob laptop',
      ]);
    });

    it('a mission that does not run any more is named apart, with its state', async () => {
      const stopped = await issueMission(rig, ada, githubDraft(rig, { name: 'Stopped' }));
      await issueMission(rig, ada, githubDraft(rig, { name: 'Running' }));
      const revoked = await rig.root.missions.service.revoke(ada, stopped.id);
      expect(revoked.ok).toBe(true);

      const view = await now(ada);
      expect(view.running.map((mission) => mission.name)).toEqual(['Running']);
      expect(view.stopped).toMatchObject([{ id: stopped.id, name: 'Stopped', state: 'revoked' }]);
      expect(view.totals).toMatchObject({ missions: 2, stopped: 1 });
    });
  });

  describe('readSetup', () => {
    it('says what is configured: the sign-in and telemetry, and nothing per service', async () => {
      const setup = await readSetup(setupDepsOf(rig.root));
      // No service needs an OAuth client declared (ADR gmail-over-imap-with-an-app-password).
      expect(Object.keys(setup).sort()).toEqual(['sign_in', 'telemetry']);
      expect(setup.telemetry).toEqual({ enabled: false, decided: false });
    });
  });
});

/** The length in seconds of a period a request reads (its right's current one). */
function lengthOf(period: { start: string; end: string | null } | undefined): number | null {
  if (!period?.end) return null;
  return (Date.parse(period.end) - Date.parse(period.start)) / 1000;
}
