/**
 * Deleting a label the missions hold, over the real composition root, through the HTTP
 * handlers (intent scope-a-mission-with-my-own-labels, "Delete a label the missions hold";
 * ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-12).
 *
 * What is proven here:
 *
 *   - unconfirmed, nothing is deleted: 409 `label-held` lists the missions, each saying
 *     whether it then reaches nothing on the account;
 *   - confirmed, the label is taken out of them and deleted, with the rules naming it: a
 *     holding that also named items keeps them, one that held only the label reaches
 *     nothing and keeps its permissions;
 *   - each mission changed gets a version, an edit by the person who deleted the label,
 *     and the audit of the deletion names them.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { MissionDraft } from '../../../src/server/missions';
import type { MissionRecord } from '../../../src/server/store/types';
import { DAY_SECONDS, openAuditRig, type OperatorRig } from '../audit/support';
import { sessionHeaders } from '../missions/support';

const VERCEL_READ = 'vercel.read-account';

describe('deleting a label the missions hold', () => {
  let rig: OperatorRig;
  let front: string;

  const vercelId = () => rig.seeded.vercel.account.id;
  const project = (ref: string) => {
    const found = rig.seeded.vercel.resources.find((r) => r.ref === ref);
    if (!found) throw new Error(`no ${ref}`);
    return found;
  };

  /** Ada's mission on Vercel: the label `front`, and the projects named beside it. */
  async function issue(name: string, named: readonly string[]): Promise<MissionRecord> {
    const draft: MissionDraft = {
      name,
      period: { kind: 'recurring', length_seconds: DAY_SECONDS },
      expires_at: null,
      accounts: [
        {
          account_id: vercelId(),
          label: 'front',
          resources: { scope: 'selected', resource_ids: named.map((ref) => project(ref).id) },
          policy: [
            {
              risk_id: VERCEL_READ,
              quota: 5,
              rate_limit: { max: 5, window_seconds: 60 },
              gate: 'approval',
            },
          ],
        },
      ],
    };
    const issued = await rig.root.missions.service.issue(rig.seeded.ada, draft);
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return issued.mission;
  }

  async function remove(
    confirm: boolean,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const url = `https://gateway.example.com/api/accounts/${vercelId()}/labels/${front}${confirm ? '?confirm=true' : ''}`;
    const response = await rig.root.accounts.handlers.deleteLabel(
      new Request(url, {
        method: 'DELETE',
        headers: await sessionHeaders(rig.root, rig.seeded.ada),
      }),
      vercelId(),
      front,
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  beforeEach(async () => {
    rig = await openAuditRig();
    const labels = rig.root.store.labels;
    front = (
      await labels.createUserLabel({
        accountId: vercelId(),
        level: 'project',
        name: 'front',
        pattern: null,
        itemIds: [project('prj_app').id],
      })
    ).id;
    const api = await labels.createUserLabel({
      accountId: vercelId(),
      level: 'project',
      name: 'api',
      pattern: null,
      itemIds: [],
    });
    await labels.createRule(vercelId(), [front, api.id]);
  });

  afterEach(async () => {
    await rig.root.close();
  });

  it('lists the missions first, then takes the label out of them once confirmed', async () => {
    const only = await issue('only the label', []);
    const both = await issue('the label and prj_web', ['prj_web']);

    const asked = await remove(false);
    expect(asked.status).toBe(409);
    expect(asked.body.error).toBe('label-held');
    expect(asked.body.missions).toEqual(
      expect.arrayContaining([
        { id: only.id, name: 'only the label', reaches_nothing: true },
        { id: both.id, name: 'the label and prj_web', reaches_nothing: false },
      ]),
    );
    expect(rig.root.store.labels.labelsOf(vercelId()).map((l) => l.name)).toContain('front');

    const done = await remove(true);
    expect(done.status).toBe(200);
    expect(done.body.deleted).toBe(front);
    const left = rig.root.store.labels;
    expect(left.labelsOf(vercelId()).map((l) => l.name)).not.toContain('front');
    expect(left.rulesOf(vercelId())).toEqual([]);

    const onlyNow = await rig.root.store.missions.getById(only.id);
    const holding = onlyNow?.accounts[0]?.holdings[0];
    expect(holding).toMatchObject({ label: null, resourceIds: [] });
    expect(onlyNow?.policy.map((l) => l.riskId)).toContain(VERCEL_READ);

    const bothNow = await rig.root.store.missions.getById(both.id);
    expect(bothNow?.accounts[0]?.holdings[0]).toMatchObject({
      label: null,
      resourceIds: [project('prj_web').id],
    });

    for (const mission of [only, both]) {
      const [latest] = await rig.root.store.missionVersions.list(mission.id);
      expect(latest).toMatchObject({
        number: 2,
        cause: 'edit',
        author: { kind: 'person', userId: rig.seeded.ada.id },
      });
    }
    const audited = await rig.root.store.audit.list({
      kind: 'admin',
      act: 'account-label-changed',
    });
    const deletion = audited.find(
      (e) => e.kind === 'admin' && (e.after as { label?: unknown }).label === null,
    );
    const after = deletion?.kind === 'admin' ? (deletion.after as Record<string, unknown>) : {};
    expect(after.label).toBeNull();
    expect([...((after.missions_changed as string[] | undefined) ?? [])].sort()).toEqual(
      [only.id, both.id].sort(),
    );
  });

  it('deletes a label no mission holds at once', async () => {
    const done = await remove(false);
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ deleted: front, missions: [] });
  });
});
