/**
 * An edit or a restore of a mission that already holds something the store would refuse
 * today: a rule of an account added since (or an item relabelled since), a line whose
 * permission no catalog knows any more, an item no longer found. Over the real
 * composition root, through the HTTP handlers (intent scope-a-mission-with-my-own-labels,
 * "Save an edit to a mission that already breaks a rule").
 *
 * What is proven here:
 *
 *   - only what the edit moves is checked again: an edit that leaves a broken account's
 *     holdings as they are saves, and the broken part stays refused at the call;
 *   - an edit that moves a holding into breaking a rule is refused with the rule's words;
 *   - an edit or a restore never answers 500: a refusal of the store is a 4xx whose
 *     message names what it refused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadMissionContext } from '../../../src/server/execution/mission-context';
import type { MissionDraft } from '../../../src/server/missions';
import { RuleBrokenError } from '../../../src/server/store';
import type { MissionRecord } from '../../../src/server/store/types';
import { DAY_SECONDS, githubDraft, openAuditRig, type OperatorRig } from '../audit/support';

import { sessionHeaders } from './support';

const VERCEL_READ = 'vercel.read-account';

describe('saving an edit to a mission that already breaks a rule', () => {
  let rig: OperatorRig;
  let mission: MissionRecord;

  const vercelId = () => rig.seeded.vercel.account.id;
  const project = (ref: string) => {
    const found = rig.seeded.vercel.resources.find((r) => r.ref === ref);
    if (!found) throw new Error(`no ${ref}`);
    return found;
  };

  /** Ada's mission: Vercel on the projects given, GitHub's reads, PRs and merges. */
  async function issue(refs: readonly string[]): Promise<MissionRecord> {
    const draft: MissionDraft = {
      name: 'vaubaan cloud',
      period: { kind: 'recurring', length_seconds: DAY_SECONDS },
      expires_at: null,
      accounts: [
        {
          account_id: vercelId(),
          resources: { scope: 'selected', resource_ids: refs.map((ref) => project(ref).id) },
          policy: [
            {
              risk_id: VERCEL_READ,
              quota: 5,
              rate_limit: { max: 5, window_seconds: 60 },
              gate: 'approval',
            },
          ],
        },
        ...githubDraft(rig).accounts,
      ],
    };
    const issued = await rig.root.missions.service.issue(rig.seeded.ada, draft);
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return issued.mission;
  }

  /** The owner labels prj_app "front", prj_web "api", and keeps them apart, after issuance. */
  async function ruleFrontApartFromApi(): Promise<void> {
    const labels = rig.root.store.labels;
    const front = await labels.createUserLabel({
      accountId: vercelId(),
      level: 'project',
      name: 'front',
      pattern: null,
      itemIds: [project('prj_app').id],
    });
    const api = await labels.createUserLabel({
      accountId: vercelId(),
      level: 'project',
      name: 'api',
      pattern: null,
      itemIds: [project('prj_web').id],
    });
    await labels.createRule(vercelId(), [front.id, api.id]);
  }

  /**
   * The mission's own draft as the edit form sends it (every account as its holdings, each
   * with its stored id), with `change` applied, posted to the edit door.
   */
  async function postEdit(
    change: (draft: MissionDraft) => MissionDraft,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const view = await rig.root.missions.service.editView(rig.seeded.ada, mission.id);
    if (!view) throw new Error('no edit view');
    const asForm: MissionDraft = {
      ...view.draft,
      accounts: view.draft.accounts.map((line) => {
        if (line.holdings !== undefined) return line;
        const { account_id, ...set } = line;
        const stored = view.snapshot.accounts.find((c) => c.account_id === account_id);
        const id = stored?.holdings[0]?.id ?? undefined;
        return { account_id, holdings: [{ ...(id ? { id } : {}), ...set }] };
      }),
    };
    const response = await rig.root.missions.handlers.edit(
      new Request(`https://gateway.example.com/api/missions/${mission.id}/edit`, {
        method: 'POST',
        headers: await sessionHeaders(rig.root, rig.seeded.ada),
        body: JSON.stringify({ draft: change(asForm), revision: view.revision }),
      }),
      mission.id,
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  async function postRestore(
    number: number,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await rig.root.missions.handlers.restoreVersion(
      new Request(
        `https://gateway.example.com/api/missions/${mission.id}/versions/${number}/restore`,
        { method: 'POST', headers: await sessionHeaders(rig.root, rig.seeded.ada) },
      ),
      mission.id,
      String(number),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Every line of the accounts `which` picks, at gate `auto`. */
  const allAuto =
    (which: (accountId: string) => boolean) =>
    (draft: MissionDraft): MissionDraft => ({
      ...draft,
      accounts: draft.accounts.map((a) =>
        which(a.account_id ?? '')
          ? {
              ...a,
              holdings: a.holdings?.map((h) => ({
                ...h,
                policy: h.policy?.map((p) => ({ ...p, gate: 'auto' as const })),
              })),
            }
          : a,
      ),
    });
  const renamed = (name: string) => (draft: MissionDraft) => ({ ...draft, name });

  const fresh = async (): Promise<MissionRecord> => {
    const record = await rig.root.store.missions.getById(mission.id);
    if (!record) throw new Error('the mission vanished');
    return record;
  };
  const vercelReach = async () =>
    (await fresh()).accounts
      .find((a) => a.accountId === vercelId())
      ?.holdings.flatMap((h) => h.resourceIds)
      .sort();
  const ruleBrokenAtTheCall = async () => {
    const context = await loadMissionContext(
      rig.root.store,
      await fresh(),
      {
        id: 'test-token',
        prefix: 'vbn_test',
        holder: { kind: 'member', user_id: rig.seeded.ada.id, display: rig.seeded.ada.email },
      },
      [],
    );
    return context.accounts.find((a) => a.id === vercelId())?.rule_broken;
  };

  beforeEach(async () => {
    rig = await openAuditRig();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rig.root.close();
  });

  it('saves an edit of another account, and the broken account stays refused at the call', async () => {
    mission = await issue(['prj_app', 'prj_web']);
    await ruleFrontApartFromApi();
    const before = await vercelReach();

    const answer = await postEdit(allAuto((id) => id !== vercelId()));

    expect(answer.status).toBe(200);
    expect(await vercelReach()).toEqual(before);
    expect(await ruleBrokenAtTheCall()).toBeDefined();
  });

  it("saves an edit of the broken account's permissions that leaves its holdings as they are", async () => {
    mission = await issue(['prj_app', 'prj_web']);
    await ruleFrontApartFromApi();

    const answer = await postEdit(allAuto((id) => id === vercelId()));

    expect(answer.status).toBe(200);
    const line = (await fresh()).policy.find((p) => p.riskId === VERCEL_READ);
    expect(line?.gate).toBe('auto');
    expect(await ruleBrokenAtTheCall()).toBeDefined();
  });

  it('refuses an edit that moves a holding into breaking a rule, with the rule in its words', async () => {
    mission = await issue(['prj_app']);
    await ruleFrontApartFromApi();

    const answer = await postEdit((draft) => ({
      ...draft,
      accounts: draft.accounts.map((a) =>
        a.account_id === vercelId()
          ? {
              ...a,
              holdings: a.holdings?.map((h) => ({
                ...h,
                resources: {
                  scope: 'selected' as const,
                  resource_ids: [project('prj_app').id, project('prj_web').id],
                },
              })),
            }
          : a,
      ),
    }));

    expect(answer.status).toBe(422);
    expect(String(answer.body.message)).toMatch(/front/);
    expect(String(answer.body.message)).toMatch(/api/);
    expect(await vercelReach()).toEqual([project('prj_app').id]);
  });

  it('saves an edit when a line of an account the edit leaves alone names a permission no catalog knows', async () => {
    mission = await issue(['prj_app']);
    rig.root.store.db
      .prepare(`UPDATE mission_policy SET risk_id = 'github.gone-risk' WHERE risk_id = ?`)
      .run('github.create-pr');

    const answer = await postEdit(allAuto((id) => id === vercelId()));

    expect(answer.status).toBe(200);
    expect((await fresh()).policy.some((p) => p.riskId === 'github.gone-risk')).toBe(true);
  });

  it('saves an edit when a holding the edit leaves alone names an item no longer found', async () => {
    mission = await issue(['prj_app', 'prj_web']);
    const db = rig.root.store.db;
    // A row gone from under the mission (written before the foreign keys held it).
    db.pragma('foreign_keys = OFF');
    db.prepare('DELETE FROM account_resources WHERE id = ?').run(project('prj_web').id);
    db.pragma('foreign_keys = ON');

    const answer = await postEdit(allAuto((id) => id !== vercelId()));

    expect(answer.status).toBe(200);
  });

  it('restores a past version of a mission whose untouched account breaks a rule', async () => {
    mission = await issue(['prj_app', 'prj_web']);
    expect((await postEdit(renamed('vaubaan cloud, renamed'))).status).toBe(200);
    await ruleFrontApartFromApi();

    const answer = await postRestore(1);

    expect(answer.status).toBe(200);
    expect((await fresh()).name).toBe('vaubaan cloud');
    expect(await ruleBrokenAtTheCall()).toBeDefined();
  });

  it('restores a past version whose untouched line names a permission no catalog knows', async () => {
    mission = await issue(['prj_app']);
    expect((await postEdit(renamed('vaubaan cloud, renamed'))).status).toBe(200);
    rig.root.store.db
      .prepare(`UPDATE mission_policy SET risk_id = 'github.gone-risk' WHERE risk_id = ?`)
      .run('github.create-pr');

    const answer = await postRestore(1);

    expect(answer.status).toBe(200);
    expect((await fresh()).name).toBe('vaubaan cloud');
  });

  it('answers an edit the store refuses with a 422 naming the rule, never a 500', async () => {
    mission = await issue(['prj_app']);
    vi.spyOn(rig.root.store.missions, 'edit').mockRejectedValue(
      new RuleBrokenError(vercelId(), 'you cannot mix api and front', ['api', 'front']),
    );

    const answer = await postEdit(renamed('Never saved'));

    expect(answer.status).toBe(422);
    expect(answer.body.message).toMatch(/you cannot mix api and front/i);
  });

  it('answers a restore the store refuses with a 422 naming the rule, never a 500', async () => {
    mission = await issue(['prj_app']);
    expect((await postEdit(renamed('vaubaan cloud, renamed'))).status).toBe(200);
    vi.spyOn(rig.root.store.missions, 'edit').mockRejectedValue(
      new RuleBrokenError(vercelId(), 'you cannot mix api and front', ['api', 'front']),
    );

    const answer = await postRestore(1);

    expect(answer.status).toBe(422);
    expect(answer.body.message).toMatch(/you cannot mix api and front/i);
  });
});
