/**
 * Deleting a label the missions pick (risk model, "A label deleted"; intent
 * scope-a-mission-with-my-own-labels, "Delete a label the missions hold"; ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-12).
 *
 * What is proven here:
 *
 *   - unconfirmed, nothing is deleted: the store refuses (`LabelHeldError`) and lists the
 *     missions, each saying whether it then reaches nothing on the account;
 *   - confirmed by an owner, the label is taken out of them and deleted, with the rules
 *     naming it: a mission that picks another label keeps it, one that picked only this one
 *     reaches nothing on the account;
 *   - each mission changed gets a version, an edit by the owner who confirmed;
 *   - an owner's label of the old card model, which no mission picks, goes at once through
 *     the HTTP handler.
 *
 * The account screen that sends the confirmation is Lot 6's: the refusal is the store's.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { MissionDraft } from '../../../src/server/missions';
import type { MissionRecord } from '../../../src/server/store/types';
import { LabelHeldError } from '../../../src/server/store/errors';
import { sortAccount } from '../../support/store/labels';
import { openAuditRig, type OperatorRig } from '../audit/support';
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

  /** The rights both labels carry. */
  const RIGHTS = {
    [VERCEL_READ]: { gate: 'approval' as const, quota: 5, rateLimit: 5, rateWindowSeconds: 60 },
  };
  /** Vercel sorted: `front` holds prj_app, `api` prj_web, each with RIGHTS; or `api` alone. */
  const sortVercel = (withFront: boolean, confirmedBy?: string) =>
    sortAccount(rig.root.store, vercelId(), {
      labels: {
        ...(withFront ? { front: { when: ['identifier prj_app'], rights: RIGHTS } } : {}),
        api: { when: ['identifier prj_web'], rights: RIGHTS },
      },
      ...(confirmedBy !== undefined ? { confirmedBy } : {}),
    });

  /** Ada's mission on Vercel, picking these labels. */
  async function issue(name: string, labels: readonly string[]): Promise<MissionRecord> {
    const draft: MissionDraft = {
      name,
      expires_at: null,
      accounts: [{ account_id: vercelId(), labels: [...labels] }],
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

  it('lists the missions first, then takes the label out of them once an owner confirmed', async () => {
    const ids = sortVercel(true);
    const only = await issue('only front', ['front']);
    const both = await issue('front and api', ['front', 'api']);

    const sorting = rig.root.store.accountSorting.sortingOf(vercelId());
    let refused: unknown;
    try {
      sortVercel(false);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(LabelHeldError);
    expect((refused as LabelHeldError).labels).toEqual(['front']);
    expect((refused as LabelHeldError).missions).toEqual(
      expect.arrayContaining([
        { id: only.id, name: 'only front', reaches_nothing: true },
        { id: both.id, name: 'front and api', reaches_nothing: false },
      ]),
    );
    // Nothing written: the labels, the rules, the picks and the versions as they were.
    expect(rig.root.store.accountSorting.sortingOf(vercelId())).toEqual(sorting);
    expect((await rig.root.store.missions.getById(only.id))?.accounts).toEqual(only.accounts);
    expect(await rig.root.store.missionVersions.list(only.id)).toHaveLength(1);

    sortVercel(false, rig.seeded.ada.id);
    const left = rig.root.store.accountSorting.sortingOf(vercelId());
    expect(left.labels.map((l) => l.name)).not.toContain('front');
    expect(left.rules.map((r) => r.labelId)).toEqual([ids.api]);

    const onlyNow = await rig.root.store.missions.getById(only.id);
    expect(onlyNow?.accounts.flatMap((a) => a.labelIds)).toEqual([]);
    expect(onlyNow?.lines).toEqual([]);
    const bothNow = await rig.root.store.missions.getById(both.id);
    expect(bothNow?.accounts).toEqual([{ accountId: vercelId(), labelIds: [ids.api] }]);

    for (const mission of [only, both]) {
      const [latest] = await rig.root.store.missionVersions.list(mission.id);
      expect(latest).toMatchObject({
        number: 2,
        cause: 'edit',
        author: { kind: 'person', userId: rig.seeded.ada.id },
      });
    }
  });

  it('deletes at once an owner label of the old card model, which no mission picks', async () => {
    const done = await remove(false);
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ deleted: front, missions: [] });
  });
});
