/**
 * Re-run, cancel and start my workflows through the real execution door (intent
 * let-my-agent-build-and-debug-my-ci, risk model §7.2bis, §7.4): the real GitHub
 * plugin, a mission holding `acme/app:main` only, a mocked upstream (never GitHub).
 *
 * Each act is a permission of the "Run CI" verb, never of Propose or Ship; under
 * Careful it asks first, under Autonomous it runs. It must hit a branch the mission
 * holds: a re-run declared on an unheld branch is refused naming it before anything
 * leaves; one declared on `main` whose run is on another branch is declined after
 * GitHub's run is read, naming the run's branch, and nothing is posted.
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

/** A run of `acme/app` as GitHub answers it, cut to what the plugin reads. */
const runOn = (branch: string) => ({
  id: 42,
  head_branch: branch,
  head_sha: 'a'.repeat(40),
  head_repository: { full_name: 'acme/app' },
});

interface Rig extends ExecutionInstance {
  readonly upstream: MockFetch;
  readonly mission: IssuedMission;
}

async function openRig(
  trustLevels: Readonly<Record<string, string>>,
  runBranch = 'main',
): Promise<Rig> {
  const upstream = mockFetch([
    { method: 'GET', url: `${API}/actions/runs/42`, body: runOn(runBranch) },
    { method: 'GET', url: /\/git\/ref\/tags%2F/, status: 404, body: { message: 'Not Found' } },
    { method: 'POST', url: /\/actions\//, status: 201 },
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
    name: 'Keep the CI of acme/app green',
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

describe('Run CI through the door: start, re-run and cancel on a branch the mission holds', () => {
  let rig: Rig | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('each act is a permission of Run CI that asks first under Careful and runs freely under Autonomous', async () => {
    rig = await openRig({
      'github.read-code': 'careful',
      'github.workflow-start': 'careful',
      'github.workflow-rerun': 'careful',
      'github.workflow-cancel': 'careful',
      'github.artifact-delete': 'careful',
      'github.deployment-review': 'careful',
    });
    const gates = Object.fromEntries(rig.mission.mission.lines.map((e) => [e.riskId, e.gate]));
    expect(gates).toMatchObject({
      'github.workflow-start': 'approval',
      'github.workflow-rerun': 'approval',
      'github.workflow-cancel': 'approval',
    });
    const refusal = refusalOf(
      await rig.call(rig.mission, 'github__rerun_failed_jobs', {
        ...repo,
        run_id: 42,
        branch: 'main',
      }),
    );
    expect(refusal).toMatchObject({ code: 'approval-required', risk_id: 'github.workflow-rerun' });
    expect(rig.upstream.calls).toHaveLength(0);
  });

  it('a mission that ticked Propose and Ship but not Run CI is refused the act', async () => {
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
      await rig.call(rig.mission, 'github__run_workflow', { ...repo, workflow_id: 'deploy.yml' }),
    );
    expect(refusal).toMatchObject({ code: 'action-not-granted' });
    expect(refusal.missing_risks).toEqual(['github.workflow-start']);
    expect(rig.upstream.calls).toHaveLength(0);
  });

  it('under Autonomous a start on the default branch and a re-run of a run on main reach GitHub', async () => {
    rig = await openRig({
      'github.workflow-start': 'autonomous',
      'github.workflow-rerun': 'autonomous',
      'github.workflow-cancel': 'autonomous',
      'github.artifact-delete': 'autonomous',
      'github.deployment-review': 'autonomous',
    });
    const started = await rig.call(rig.mission, 'github__run_workflow', {
      ...repo,
      workflow_id: 'deploy.yml',
      inputs: { dry_run: true },
    });
    expect(started.error).toBeUndefined();
    const rerun = await rig.call(rig.mission, 'github__rerun_workflow_run', {
      ...repo,
      run_id: 42,
      branch: 'main',
    });
    expect(rerun.error).toBeUndefined();
    expect(rerun.result?.isError ?? false).toBe(false);
    const [dispatch, again] = postsOf(rig);
    expect(dispatch?.url).toBe(`${API}/actions/workflows/deploy.yml/dispatches`);
    expect(JSON.parse(String(dispatch?.body))).toEqual({
      ref: 'refs/heads/main',
      inputs: { dry_run: true },
    });
    expect(again?.url).toBe(`${API}/actions/runs/42/rerun`);
  });

  it('a re-run on a branch the mission does not hold is refused, its request citing the branch; nothing leaves', async () => {
    rig = await openRig(
      {
        'github.workflow-start': 'autonomous',
        'github.workflow-rerun': 'autonomous',
        'github.workflow-cancel': 'autonomous',
        'github.artifact-delete': 'autonomous',
        'github.deployment-review': 'autonomous',
      },
      'feature/x',
    );
    const body = await rig.call(rig.mission, 'github__cancel_workflow_run', {
      ...repo,
      run_id: 42,
      branch: 'feature/x',
    });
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

  it("a re-run declared on main whose run is on another branch is declined naming the run's branch", async () => {
    rig = await openRig(
      {
        'github.workflow-start': 'autonomous',
        'github.workflow-rerun': 'autonomous',
        'github.workflow-cancel': 'autonomous',
        'github.artifact-delete': 'autonomous',
        'github.deployment-review': 'autonomous',
      },
      'feature/x',
    );
    const body = await rig.call(rig.mission, 'github__rerun_workflow_run', {
      ...repo,
      run_id: 42,
      branch: 'main',
    });
    // Declined by the plugin: the structured refusal call-declined (spec §4.1).
    expect((body.error?.data as { code?: string } | undefined)?.code).toBe('call-declined');
    expect(JSON.stringify(body.error)).toContain(
      "run 42 is on the branch 'feature/x', not the declared branch 'main'",
    );
    expect(postsOf(rig)).toEqual([]);
  });
});
