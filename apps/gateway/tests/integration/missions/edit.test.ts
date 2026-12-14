/**
 * A mission edited after issuance by its creator (spec §3.2 "Editing a mission"; ADR
 * mission-editable-after-issuance; ADR each-label-carries-its-rights-a-mission-picks-labels).
 * Over the real composition root: the mission service, its HTTP handler, the store, the
 * budget and the execution door.
 *
 * What is proven here:
 *
 *   - every section moves in one edit: name, expiry, accounts added and removed, labels
 *     picked and unpicked: written in one transaction, traced by one `mission-changed`
 *     audit entry with each section before and after, and by one mission log summary the
 *     activity words; the rights are the labels' (an edit moves which labels, never a right);
 *   - a refusal carries, word for word, the issue a creation asking for the same thing
 *     gets; a fact unrelated to what moves (an account that needs reconnecting, kept as it
 *     is) refuses nothing; a check only the store makes answers `refused`, never a 500;
 *   - a draft carries no period (each right has its own); a stale revision is a conflict
 *     and writes nothing;
 *   - the creator only; a revoked mission is not edited; an expired one is, and an end
 *     moved into the future brings it back;
 *   - a label unpicked closes the claims and approval requests about it;
 *   - same token, same mission log, same counters: a resource whose label is unpicked is
 *     refused from the next call, one whose label is picked is reached, a right whose label
 *     is unpicked fails closed even for a call whose mission was loaded before the edit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backdateMissionEnd } from '../../support/missions/dates';

import { budgetMissionOf } from '../../../src/server/budget';
import { executionInstance, line, type ExecutionInstance } from '../../support/execution/testing';
import type { MissionDraft } from '../../../src/server/missions';
import { InvariantError } from '../../../src/server/store/errors';
import { LabelNotOfAccountError } from '../../../src/server/store/repositories/missions/core';
import type { MissionRecord } from '../../../src/server/store/types';
import { DAY_SECONDS } from '../../support/store/labels';
import {
  githubDraft,
  issueMission,
  MERGE,
  openAuditRig,
  PR,
  READ,
  seedCall,
  type OperatorRig,
} from '../audit/support';

import { sortInto } from './labelled';
import { sessionHeaders } from './support';

const COMMENT = 'github.comment-write';
const SUPABASE_READ = 'supabase.read-data';
const rate = { rateLimit: 50, rateWindowSeconds: 60, periodSeconds: DAY_SECONDS };

describe('editing a mission after issuance', () => {
  let rig: OperatorRig;
  let mission: MissionRecord;
  /** The GitHub labels: `app` (reads 5, pull requests 2), `infra` (merges asked), `web` (comments 3). */
  let github: Record<string, string>;
  let supabase: Record<string, string>;

  beforeEach(async () => {
    rig = await openAuditRig();
    github = sortInto(rig.root, rig.seeded.github.account, {
      app: {
        when: ['name acme/app'],
        with: { rights: { [READ]: { quota: 5, ...rate }, [PR]: { quota: 2, ...rate } } },
      },
      infra: {
        when: ['name acme/infra'],
        with: { rights: { [MERGE]: { gate: 'approval', quota: 2, ...rate } } },
      },
      web: {
        when: ['name acme/web'],
        with: { rights: { [COMMENT]: { quota: 3, rateLimit: 5, rateWindowSeconds: 60 } } },
      },
    });
    supabase = sortInto(rig.root, rig.seeded.supabase.account, {
      staging: { when: ['env staging'], with: { rights: { [SUPABASE_READ]: { quota: 10 } } } },
    });
    mission = await issueMission(
      rig,
      rig.seeded.ada,
      githubDraft(rig, {
        accounts: [{ account_id: rig.seeded.github.account.id, labels: ['app', 'infra'] }],
      }),
    );
  });
  afterEach(async () => {
    await rig.root.close();
  });

  const service = () => rig.root.missions.service;
  const fresh = async (): Promise<MissionRecord> => {
    const record = await rig.root.store.missions.getById(mission.id);
    if (!record) throw new Error('the mission vanished');
    return record;
  };
  const view = async () => {
    const found = await service().editView(rig.seeded.ada, mission.id);
    if (!found) throw new Error('no edit view');
    return found;
  };
  /** The mission's own draft with `change` applied, and its revision. */
  const edited = async (change: (draft: MissionDraft) => MissionDraft) => {
    const current = await view();
    return { draft: change(current.draft), revision: current.revision };
  };
  const picking = (labels: string[]) => (draft: MissionDraft) => ({
    ...draft,
    accounts: draft.accounts.map((c) =>
      c.account_id === rig.seeded.github.account.id ? { ...c, labels } : c,
    ),
  });
  const audits = async () =>
    (await rig.root.store.audit.list({ kind: 'admin' })).flatMap((e) =>
      e.kind === 'admin' && e.act === 'mission-changed' ? [e] : [],
    );
  const events = async () => {
    const missionLog = await rig.root.store.missionLogs.getByMission(mission.id);
    return missionLog ? rig.root.store.missionLogs.listEvents(missionLog.id) : [];
  };

  it('moves every section in one edit, with the same token and the same counters', async () => {
    // A mission log with two reads, so the counters and the events have somewhere to be.
    for (let n = 1; n <= 2; n += 1) {
      expect(
        (await seedCall(rig, await fresh(), { risks: [READ], args: { n } })).result.outcome,
      ).toBe('allowed');
    }
    const tokensBefore = await rig.root.store.missions.listTokens(mission.id);
    const expiry = new Date(Date.now() + 7 * 86_400_000).toISOString();

    const body = await edited((draft) => ({
      ...picking(['app', 'web'])(draft),
      name: 'Ship the billing page, and the invoices',
      expires_at: expiry,
      accounts: [
        ...picking(['app', 'web'])(draft).accounts,
        { account_id: rig.seeded.supabase.account.id, labels: ['staging'] },
      ],
    }));
    const result = await service().edit(rig.seeded.ada, mission.id, body);
    expect(result).toMatchObject({ ok: true, requests_closed: [] });

    const after = await fresh();
    expect(after.name).toBe('Ship the billing page, and the invoices');
    expect(after.expiresAt).toBe(expiry);
    expect(after.accounts).toEqual([
      { accountId: rig.seeded.github.account.id, labelIds: [github.app, github.web] },
      { accountId: rig.seeded.supabase.account.id, labelIds: [supabase.staging] },
    ]);
    // The rights are the labels' picked now: `infra`'s merge is gone, `web`'s comments come.
    const lines = new Map(budgetMissionOf(after).policy.map((p) => [p.risk_id, p]));
    expect(lines.get(READ)).toEqual({
      holding_id: github.app,
      risk_id: READ,
      quota: 5,
      rate_limit: { max: 50, window_seconds: 60 },
      gate: 'auto',
      period_seconds: DAY_SECONDS,
    });
    expect(lines.has(MERGE)).toBe(false);
    expect(lines.get(COMMENT)).toMatchObject({ holding_id: github.web, quota: 3 });
    expect(lines.get(SUPABASE_READ)).toMatchObject({ holding_id: supabase.staging, quota: 10 });

    // Same keys; what was used stays used (2 of `app`'s 5).
    expect(await rig.root.store.missions.listTokens(mission.id)).toEqual(tokensBefore);
    const next = await seedCall(rig, after, { risks: [READ], args: { n: 3 } });
    expect(next.result).toMatchObject({ outcome: 'allowed', remaining: { [READ]: 2 } });

    // One audit entry, each section that moved before and after.
    const [entry, ...others] = await audits();
    expect(others).toEqual([]);
    expect(entry?.before).toEqual({
      name: 'Ship the billing page',
      expires_at: null,
      accounts: [rig.seeded.github.account.id],
      labels: [{ account_id: rig.seeded.github.account.id, label_ids: [github.app, github.infra] }],
    });
    expect(entry?.after).toMatchObject({
      name: 'Ship the billing page, and the invoices',
      expires_at: expiry,
      accounts: [rig.seeded.github.account.id, rig.seeded.supabase.account.id],
      labels: [{ account_id: rig.seeded.github.account.id, label_ids: [github.app, github.web] }],
      requests_closed: [],
    });

    // One summary on the mission log, in the activity's words.
    const kinds = (await events()).map((e) => e.kind).filter((k) => !k.startsWith('call-'));
    expect(kinds).toEqual(['mission-changed']);
    const activity = await rig.root.audit.missionLogs.get(rig.seeded.ada, mission.id);
    const worded = activity?.events.find((e) => e.kind === 'mission-changed');
    expect(worded?.mission_change).toEqual(
      expect.arrayContaining([
        'renamed',
        `end date set to ${expiry.slice(0, 10)}`,
        '1 account added',
        '1 label added',
        '1 label removed',
      ]),
    );
  });

  it('refuses with the very issue a creation gets, and judges only what moves', async () => {
    const body = await edited(picking(['app', 'no-such-label']));
    const result = await service().edit(rig.seeded.ada, mission.id, body);
    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'refused') throw new Error(JSON.stringify(result));
    const creation = await service().preview(rig.seeded.ada, body.draft);
    expect(result.issues).toEqual(creation.issues.filter((i) => i.code === 'unknown-label'));
    expect(result.issues.map((i) => i.code)).toEqual(['unknown-label']);
    expect(await audits()).toEqual([]);

    // The GitHub account needs reconnecting: a creation would refuse it, a rename is not.
    await rig.root.store.accounts.markExpired(rig.seeded.github.account.id);
    const renamed = await edited((draft) => ({ ...draft, name: 'Renamed while expired' }));
    expect(
      (await service().preview(rig.seeded.ada, renamed.draft)).issues.map((i) => i.code),
    ).toContain('account-unavailable');
    expect(await service().edit(rig.seeded.ada, mission.id, renamed)).toMatchObject({ ok: true });
    expect((await fresh()).name).toBe('Renamed while expired');

    // Picking one more label on it is judged, with the creation's words.
    const wider = await edited(picking(['app', 'infra', 'web']));
    const refusal = await service().edit(rig.seeded.ada, mission.id, wider);
    const widerCreation = await service().preview(rig.seeded.ada, wider.draft);
    expect(refusal).toMatchObject({ ok: false, reason: 'refused' });
    expect(refusal.ok === false && refusal.reason === 'refused' ? refusal.issues : []).toEqual(
      widerCreation.issues.filter((i) => i.code === 'account-unavailable'),
    );
  });

  it('answers `refused`, never a 500, when only the store refuses: an edit and a restore', async () => {
    const headers = await sessionHeaders(rig.root, rig.seeded.ada);
    const write = vi.spyOn(rig.root.store.missions, 'edit');
    write.mockRejectedValueOnce(
      new LabelNotOfAccountError(rig.seeded.github.account.id, github.web ?? ''),
    );
    const body = await edited(picking(['app', 'web']));
    const answer = await rig.root.missions.handlers.edit(
      new Request(`https://gateway.example.com/api/missions/${mission.id}/edit`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
      mission.id,
    );
    expect(answer.status).toBe(422);
    expect(await answer.json()).toMatchObject({
      error: 'refused',
      issues: [{ code: 'unknown-label', account_id: rig.seeded.github.account.id }],
    });

    expect(await service().edit(rig.seeded.ada, mission.id, body)).toMatchObject({ ok: true });
    write.mockRejectedValueOnce(new InvariantError('a label picked twice'));
    expect(await service().restore(rig.seeded.ada, mission.id, 1)).toMatchObject({
      ok: false,
      reason: 'refused',
      issues: [
        { code: 'store-refused', message: 'The mission was not saved: a label picked twice.' },
      ],
    });
    // Nothing was written by either refusal.
    expect((await fresh()).accounts[0]?.labelIds).toEqual([github.app, github.web]);
    expect(await rig.root.store.missionVersions.list(mission.id)).toHaveLength(2);
  });

  it('refuses a period in the draft, and a stale revision is a conflict that writes nothing', async () => {
    const period = await edited((draft) => ({
      ...draft,
      period: { kind: 'recurring', length_seconds: 3600 },
    }));
    expect(await service().edit(rig.seeded.ada, mission.id, period)).toMatchObject({
      ok: false,
      reason: 'invalid-edit',
    });

    const stale = await edited((draft) => ({ ...draft, name: 'First' }));
    expect(await service().edit(rig.seeded.ada, mission.id, stale)).toMatchObject({ ok: true });
    const again = { ...stale, draft: { ...stale.draft, name: 'Second' } };
    expect(await service().edit(rig.seeded.ada, mission.id, again)).toEqual({
      ok: false,
      reason: 'conflict',
    });
    expect((await fresh()).name).toBe('First');
  });

  it('writes nothing when nothing moves', async () => {
    const same = await edited((draft) => draft);
    expect(await service().edit(rig.seeded.ada, mission.id, same)).toMatchObject({ ok: true });
    expect(await audits()).toEqual([]);
    expect((await fresh()).updatedAt).toBe(mission.updatedAt);
  });

  it('is the creator’s alone; a revoked mission is not edited, an expired one is and comes back', async () => {
    const body = await edited((draft) => ({ ...draft, name: 'Not yours' }));
    expect(await service().edit(rig.seeded.bob, mission.id, body)).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect(await service().edit(rig.operator, mission.id, body)).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect(await service().editView(rig.seeded.bob, mission.id)).toBeNull();

    // Expired: edited, and an end moved into the future brings it back.
    backdateMissionEnd(rig.root.store, mission.id, new Date(Date.now() - 1000).toISOString());
    await rig.root.store.missions.setStatus(mission.id, 'expired');
    const later = new Date(Date.now() + 86_400_000).toISOString();
    const revive = await edited((draft) => ({ ...draft, expires_at: later }));
    expect(await service().edit(rig.seeded.ada, mission.id, revive)).toMatchObject({ ok: true });
    expect(await fresh()).toMatchObject({ status: 'active', expiresAt: later, closedAt: null });

    await service().revoke(rig.seeded.ada, mission.id);
    const revoked = await edited((draft) => ({ ...draft, name: 'Too late' }));
    expect(await service().edit(rig.seeded.ada, mission.id, revoked)).toEqual({
      ok: false,
      reason: 'inactive',
      state: 'revoked',
    });
  });

  it('closes the claims and approval requests about a label unpicked, and only those', async () => {
    // A claim on READ (`app`'s quota 5 spent) and an approval request on MERGE (`infra`).
    for (let n = 1; n <= 5; n += 1)
      await seedCall(rig, await fresh(), { risks: [READ], args: { n } });
    const claim = await seedCall(rig, await fresh(), { risks: [READ], args: { n: 6 } });
    const approval = await seedCall(rig, await fresh(), { tool: 'github__merge', risks: [MERGE] });
    expect(claim.result.outcome).toBe('refused');
    expect(approval.result.outcome).toBe('refused');
    const claimId = claim.result.outcome === 'refused' ? claim.result.request_id : null;
    const approvalId = approval.result.outcome === 'refused' ? approval.result.request_id : null;

    const result = await service().edit(rig.seeded.ada, mission.id, await edited(picking(['app'])));
    expect(result).toMatchObject({ ok: true, requests_closed: [approvalId] });

    const requests = await rig.root.store.requests.listForMission(mission.id);
    expect(requests.find((r) => r.id === approvalId)).toMatchObject({
      state: 'refused',
      decidedByUserId: rig.seeded.ada.id,
      decision: { resolution: 'mission-changed', removed: [MERGE] },
      hasArguments: false,
    });
    expect(requests.find((r) => r.id === claimId)?.state).toBe('open');
    const [entry] = await audits();
    expect(entry?.after).toMatchObject({ requests_closed: [approvalId] });
    const closed = (await events()).find(
      (e) =>
        e.kind === 'request' &&
        (e.details as { request_id?: string; state?: string } | null)?.request_id === approvalId &&
        (e.details as { state?: string } | null)?.state !== undefined,
    );
    expect(closed?.details).toMatchObject({ state: 'refused', reason: 'mission-changed' });

    // A call loaded before the edit, touching the right of the label unpicked, fails closed.
    await expect(
      seedCall(rig, mission, { tool: 'github__merge', risks: [MERGE] }),
    ).rejects.toThrow();
  });

  it('answers over HTTP: 200 with the changes, 409 on a conflict, 422 with the issues', async () => {
    const headers = await sessionHeaders(rig.root, rig.seeded.ada);
    const post = (body: unknown) =>
      rig.root.missions.handlers.edit(
        new Request(`https://gateway.example.com/api/missions/${mission.id}/edit`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        }),
        mission.id,
      );
    const body = await edited((draft) => ({ ...draft, name: 'Over HTTP' }));
    const ok = await post(body);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      changes: { name: { before: 'Ship the billing page', after: 'Over HTTP' } },
    });
    expect((await post(body)).status).toBe(409);
    const refused = await edited((draft) => ({ ...draft, name: '' }));
    const answer = await post(refused);
    expect(answer.status).toBe(422);
    expect(await answer.json()).toMatchObject({
      error: 'refused',
      issues: [{ code: 'name-missing' }],
    });
    expect((await post({ draft: refused.draft })).status).toBe(400);
  });
});

describe('an edited mission at the execution door', () => {
  let rig: ExecutionInstance;
  beforeEach(async () => {
    rig = await executionInstance();
  });
  afterEach(async () => {
    await rig.close();
  });

  it('reaches the resources of a label picked and refuses those of one unpicked from the next call, same token', async () => {
    const issued = await rig.issue({ policy: [line('depot.read', 10)], spaces: ['app-staging'] });
    // A second label, `mission-2`, holding `scratch` with its own rights.
    await rig.issue({ policy: [line('depot.read', 9)], spaces: ['scratch'] });
    expect(
      (await rig.call(issued, 'depot__read_item', { space: 'app-staging' })).error,
    ).toBeUndefined();
    expect((await rig.call(issued, 'depot__read_item', { space: 'scratch' })).error).toBeDefined();

    const service = rig.root.missions.service;
    const view = await service.editView(rig.ada, issued.mission.id);
    if (!view) throw new Error('no edit view');
    const [depot] = view.draft.accounts;
    if (!depot) throw new Error('fixture');
    const result = await service.edit(rig.ada, issued.mission.id, {
      revision: view.revision,
      draft: { ...view.draft, accounts: [{ ...depot, labels: ['mission-2'] }] },
    });
    expect(result).toMatchObject({ ok: true });

    expect(
      (await rig.call(issued, 'depot__read_item', { space: 'scratch' })).error,
    ).toBeUndefined();
    const refused = await rig.call(issued, 'depot__read_item', { space: 'app-staging' });
    expect(refused.error).toBeDefined();
    // The counters carried on: two reads allowed in all, on one mission log.
    const missionLog = await rig.root.store.missionLogs.getByMission(issued.mission.id);
    if (!missionLog) throw new Error('fixture');
    const counters = await rig.root.store.missionLogs.counters(missionLog.id);
    expect(counters.reduce((n, c) => n + c.consumed, 0)).toBe(2);
  });
});
