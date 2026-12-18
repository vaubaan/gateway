/**
 * History this version no longer writes (labels Lot 8): a gateway moved to labels keeps its
 * activity, so its `audit` table and its mission logs still hold the `gate-opened` and
 * `gate-changed` entries of the gates labels replaced. Every page that lists them reads them
 * plainly instead of failing: the Record lists the change as one this version no longer
 * describes, keeping the stored word; the mission's activity and a request's last events print
 * the stored kind. A value that is not history (an unknown object type) is still refused
 * (`corrupt-rows.test.ts`).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ACT_WORDS } from '../../../src/lib/vocabulary';
import type { AuditEntryView } from '../../../src/server/audit';
import type { MissionRecord } from '../../../src/server/store/types';
import {
  issueMission,
  NO_FILTER,
  openAuditRig,
  PR,
  seedCall,
  userViewer,
  type OperatorRig,
} from './support';

const AT = '2026-10-13T09:00:00.000Z';

describe('activity an earlier version wrote and this one no longer knows', () => {
  let rig: OperatorRig;
  let mission: MissionRecord;

  beforeEach(async () => {
    rig = await openAuditRig();
    mission = await issueMission(rig);
  });
  afterEach(async () => {
    await rig.root.close();
  });

  /** An entry as a gateway before labels left it: `audit` refuses UPDATE, not INSERT. */
  function oldGateEntry(id: string, act: string): void {
    rig.root.store.db
      .prepare(
        `INSERT INTO audit (id, ts, kind, user_id, act, object_type, object_id, mission_id)
         VALUES (?, ?, 'admin', ?, ?, 'mission', ?, ?)`,
      )
      .run(id, AT, rig.seeded.ada.id, act, mission.id, mission.id);
  }

  async function oldGateEvent(kind: string): Promise<void> {
    const log = await rig.root.store.missionLogs.getOrCreate(mission.id);
    await rig.root.store.missionLogs.recordEvent(log.id, {
      kind,
      riskId: PR,
      details: { request_id: 'r-old', period_start: AT, period_end: AT },
    });
  }

  it('lists a retired act on the Record as a change this version no longer describes, with the stored word', async () => {
    oldGateEntry('old-opened', 'gate-opened');
    oldGateEntry('old-changed', 'gate-changed');

    const { entries } = await rig.root.audit.query.search(userViewer(rig.seeded.ada, true), {
      ...NO_FILTER,
      missionId: mission.id,
    });
    const old = entries.filter(
      (e): e is Extract<AuditEntryView, { kind: 'admin' }> =>
        e.kind === 'admin' && e.id.startsWith('old-'),
    );
    expect(old.map((e) => [e.act, e.stored_act]).sort()).toEqual([
      ['unknown-act', 'gate-changed'],
      ['unknown-act', 'gate-opened'],
    ]);
    expect(old[0]?.object).toMatchObject({ type: 'mission', id: mission.id });
    expect(ACT_WORDS['unknown-act']).toBe('made a change this version no longer describes');
    expect(await rig.root.store.audit.getById('old-opened')).toMatchObject({
      act: 'unknown-act',
      stored_act: 'gate-opened',
    });
  });

  it('never writes the read-only act', async () => {
    await expect(
      rig.root.store.audit.append({
        kind: 'admin',
        ts: AT,
        user_id: rig.seeded.ada.id,
        act: 'unknown-act',
        object: { type: 'mission', id: mission.id },
        before: null,
        after: null,
      }),
    ).rejects.toThrow('unknown-act is read only');
  });

  it('prints a retired event kind as stored on the mission’s activity and on a request', async () => {
    await oldGateEvent('gate-opened');
    await oldGateEvent('gate-changed');

    const activity = await rig.root.audit.missionLogs.get(rig.seeded.ada, mission.id);
    const kinds = activity?.events.map((e) => e.kind) ?? [];
    expect(kinds).toEqual(expect.arrayContaining(['gate-opened', 'gate-changed']));

    // A request's page shows the mission log's last events, each with a summary.
    for (let i = 0; i < 2; i++) await seedCall(rig, mission, { risks: [PR] });
    const claim = await seedCall(rig, mission, { risks: [PR] });
    if (claim.result.outcome !== 'refused' || !claim.result.request_id) {
      throw new Error('expected a claim');
    }
    const view = await rig.root.requests.service.view(rig.seeded.ada, claim.result.request_id);
    if (view.outcome !== 'ok' || view.view.sort !== 'reset-counter') {
      throw new Error(`request view: ${view.outcome}`);
    }
    const lines = view.view.events.filter((e) => e.kind.startsWith('gate-'));
    expect(lines.map((e) => [e.kind, e.summary]).sort()).toEqual([
      ['gate-changed', 'gate-changed'],
      ['gate-opened', 'gate-opened'],
    ]);
  });
});
