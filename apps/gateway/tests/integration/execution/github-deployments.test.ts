/**
 * Follow my deployments and the environments they wait on, through the real execution
 * door (intent let-my-agent-build-and-debug-my-ci, risk model §7.2bis, §7.4): the real
 * GitHub plugin, a mission holding `acme/app:main` only, a mocked upstream (never GitHub).
 *
 * Deployments and environments are read under "Read the repository", at root. Approving or
 * rejecting a run waiting on an environment is a permission of Run CI, never of Read,
 * Propose or Ship: under Careful it asks first, under Autonomous it runs once GitHub
 * says the key's owner can approve, and the activity names the review on the branch of the run. It acts on
 * the run's branch, which the mission must hold.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { createGithubAccount } from '../../support/accounts/github';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { citedBy } from '../../support/requests/rig';
import type { MacroActionTrustLevels } from '../../../src/lib/missions/macro-actions';
import { heldBy, rightsAtTrustLevels } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const API = 'https://api.github.com/repos/acme/app';
const repo = { owner: 'acme', repo: 'app' };

const review = (branch = 'main') => ({
  ...repo,
  run_id: 42,
  branch,
  environment: 'production',
  state: 'approved',
  comment: 'Checks are green.',
});

interface Rig extends ExecutionInstance {
  readonly upstream: MockFetch;
  readonly mission: IssuedMission;
}

async function openRig(
  trustLevels: Readonly<Record<string, string>>,
  canApprove = true,
): Promise<Rig> {
  const upstream = mockFetch([
    {
      method: 'GET',
      url: `${API}/actions/runs/42`,
      body: { id: 42, head_branch: 'main', head_repository: { full_name: 'acme/app' } },
    },
    { method: 'GET', url: /\/git\/ref\/tags%2F/, status: 404, body: { message: 'Not Found' } },
    {
      method: 'GET',
      url: `${API}/actions/runs/42/pending_deployments`,
      body: [
        {
          environment: { id: 7, name: 'production' },
          wait_timer: 0,
          current_user_can_approve: canApprove,
          reviewers: [{ type: 'User', reviewer: { login: 'ada' } }],
        },
      ],
    },
    { method: 'POST', url: `${API}/actions/runs/42/pending_deployments`, body: [] },
    { method: 'GET', url: /\/deployments/, body: [{ id: 5, environment: 'production' }] },
    { method: 'GET', url: /\/environments/, body: { total_count: 0, environments: [] } },
  ]);
  const instance = await executionInstance({
    plugins: [githubPlugin],
    deps: { serviceFetch: upstream },
  });
  const github = await createGithubAccount(instance.root.store, {
    firstUserId: instance.ada.id,
    displayName: 'acme-org',
    token: PAT,
    repository: 'acme/app',
    branches: ['main', 'feature/x'],
  });
  const issued = await instance.root.missions.service.issue(instance.ada, {
    name: 'Ship acme/app to production',
    accounts: [
      heldBy(
        instance.root.store,
        github.id,
        ['acme/app:main'],
        rightsAtTrustLevels(
          catalogOfPlugin(instance.root.registry.get('github')!.plugin),
          trustLevels as MacroActionTrustLevels,
        ),
      ),
    ],
  });
  if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
  return {
    ...instance,
    upstream,
    mission: { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix },
  };
}

function refusalOf(body: RpcBody): Record<string, unknown> {
  if (!body.error?.data) throw new Error(`expected a refusal, got ${JSON.stringify(body)}`);
  return body.error.data;
}

const postsOf = (rig: Rig) => rig.upstream.calls.filter((c) => c.method === 'POST');

describe('Follow deployments through the door: reads at root, the review under Run CI', () => {
  let rig: Rig | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('deployments and environments are read under Read the repository, whatever ref filters the listing', async () => {
    rig = await openRig({
      'github.read-meta': 'autonomous',
      'github.read-repository': 'autonomous',
    });
    const listed = await rig.call(rig.mission, 'github__list_deployments', {
      ...repo,
      ref: 'feature/x',
    });
    expect(listed.error).toBeUndefined();
    expect(listed.result?.isError ?? false).toBe(false);
    const environments = await rig.call(rig.mission, 'github__list_environments', repo);
    expect(environments.error).toBeUndefined();
    expect(rig.upstream.calls.map((c) => new URL(c.url).pathname)).toEqual([
      '/repos/acme/app/deployments',
      '/repos/acme/app/environments',
    ]);
  });

  it('the review is a permission of Run CI that asks first under Careful', async () => {
    rig = await openRig({
      'github.read-code': 'careful',
      'github.workflow-start': 'careful',
      'github.workflow-rerun': 'careful',
      'github.workflow-cancel': 'careful',
      'github.artifact-delete': 'careful',
      'github.deployment-review': 'careful',
    });
    const gates = Object.fromEntries(rig.mission.mission.lines.map((e) => [e.riskId, e.gate]));
    expect(gates['github.deployment-review']).toBe('approval');
    const refusal = refusalOf(
      await rig.call(rig.mission, 'github__review_pending_deployments', review()),
    );
    expect(refusal).toMatchObject({
      code: 'approval-required',
      risk_id: 'github.deployment-review',
    });
    expect(rig.upstream.calls).toHaveLength(0);
  });

  it('a mission that ticked Read, Propose and Ship but not Run CI is refused the review', async () => {
    rig = await openRig({
      'github.read-code': 'autonomous',
      'github.branch-write': 'autonomous',
      'github.git-push': 'autonomous',
      'github.bulk-file-write': 'autonomous',
      'github.create-pr': 'autonomous',
      'github.branch-delete': 'autonomous',
      'github.force-push': 'autonomous',
    });
    const refusal = refusalOf(
      await rig.call(rig.mission, 'github__review_pending_deployments', review()),
    );
    expect(refusal).toMatchObject({ code: 'action-not-granted' });
    expect(refusal.missing_risks).toEqual(['github.deployment-review']);
    expect(rig.upstream.calls).toHaveLength(0);
  });

  it('under Autonomous a reviewer approves; the activity names the review on the branch of the run', async () => {
    rig = await openRig({
      'github.workflow-start': 'autonomous',
      'github.workflow-rerun': 'autonomous',
      'github.workflow-cancel': 'autonomous',
      'github.artifact-delete': 'autonomous',
      'github.deployment-review': 'autonomous',
    });
    const body = await rig.call(rig.mission, 'github__review_pending_deployments', review());
    expect(body.error).toBeUndefined();
    expect(body.result?.isError ?? false).toBe(false);
    const [posted] = postsOf(rig);
    expect(JSON.parse(String(posted?.body))).toEqual({
      environment_ids: [7],
      state: 'approved',
      comment: 'Checks are green.',
    });
    const entries = await rig.root.store.audit.list({ missionId: rig.mission.mission.id });
    const call = entries.find((e) => e.kind === 'call' && e.decision === 'allowed');
    // SDK 6: the review is a part on the run's branch; the environment is in no part.
    expect(
      call?.kind === 'call' ? (call.parts ?? []).map((p) => `${p.action} · ${p.resource}`) : null,
    ).toEqual(['github.deployment-review · acme/app:main']);
  });

  it("a key whose owner is not one of the environment's reviewers is declined naming it", async () => {
    rig = await openRig(
      {
        'github.workflow-start': 'autonomous',
        'github.workflow-rerun': 'autonomous',
        'github.workflow-cancel': 'autonomous',
        'github.artifact-delete': 'autonomous',
        'github.deployment-review': 'autonomous',
      },
      false,
    );
    const body = await rig.call(rig.mission, 'github__review_pending_deployments', review());
    // Declined by the plugin: the structured refusal call-declined (spec §4.1).
    expect((body.error?.data as { code?: string } | undefined)?.code).toBe('call-declined');
    expect(JSON.stringify(body.error)).toContain(
      "GitHub does not let the key's owner review the environment 'production' of run 42",
    );
    expect(postsOf(rig)).toEqual([]);
  });

  it('a review declared on a branch the mission does not hold is refused, its request citing it; nothing leaves', async () => {
    rig = await openRig({
      'github.workflow-start': 'autonomous',
      'github.workflow-rerun': 'autonomous',
      'github.workflow-cancel': 'autonomous',
      'github.artifact-delete': 'autonomous',
      'github.deployment-review': 'autonomous',
    });
    const body = await rig.call(
      rig.mission,
      'github__review_pending_deployments',
      review('feature/x'),
    );
    const refusal = refusalOf(body);
    expect(refusal).toMatchObject({ code: 'label-not-in-mission' });
    expect(refusal).not.toHaveProperty('cited_ref');
    expect(String(refusal.hint)).not.toContain('feature/x');
    expect(await citedBy(rig.root.store, body)).toEqual({
      type: 'branch',
      ref: 'acme/app:feature/x',
    });
    expect(rig.upstream.calls).toHaveLength(0);
  });
});
