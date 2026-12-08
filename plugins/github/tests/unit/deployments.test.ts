/**
 * Follow my deployments and the environments they wait on (intent
 * let-my-agent-build-and-debug-my-ci, risk model §7.2bis, §7.4) : the deployments,
 * their statuses, the environments with their protection rules and what a run waits
 * on are repository-wide reads ; approving or rejecting a waiting run is an act on
 * the run's branch, declined unless GitHub says the key's owner can approve, naming
 * the environment. Every request is answered by `mockFetch` ; no test reaches GitHub.
 */
import { describe, expect, test } from 'vitest';

import { serializeSlice } from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';

import { classifyGithub } from '../../src/classify.ts';
import { GITHUB_NEW_TOKEN_URL } from '../../src/credential.ts';
import { GITHUB_TOKEN_PERMISSIONS } from '../../src/permissions.ts';
import { TOOL, githubPlugin } from '../../src/index.ts';
import { branchesOf, executeCtx } from './fixtures.ts';

const repo = { owner: 'acme', repo: 'app' };
const API = 'https://api.github.com/repos/acme/app';
const HELD = branchesOf(['main', 'feature/x']);

const json = (r: { content: readonly unknown[] }): unknown =>
  JSON.parse((r.content[0] as { text: string }).text);
const textOf = (r: { content: readonly unknown[] }): string =>
  (r.content[0] as { text: string }).text;

function slices(tool: string, args: Record<string, unknown>, held = HELD): string[] {
  const outcome = classifyGithub(tool, { ...repo, ...args }, held);
  if (!('slices' in outcome)) throw new Error(outcome.denied);
  return outcome.slices.map(serializeSlice);
}

function deniedOf(tool: string, args: Record<string, unknown>): string {
  const outcome = classifyGithub(tool, { ...repo, ...args }, HELD);
  if (!('denied' in outcome)) throw new Error('expected a refusal');
  return outcome.denied;
}

async function execute(tool: string, args: Record<string, unknown>, fetch: MockFetch) {
  return githubPlugin.execute(executeCtx(fetch, HELD), tool, { ...repo, ...args });
}

const posts = (fetch: MockFetch) => fetch.calls.filter((c) => c.method === 'POST');

const review = (overrides: Record<string, unknown> = {}) => ({
  run_id: 42,
  branch: 'feature/x',
  environment: 'production',
  state: 'approved',
  comment: 'Checks are green.',
  ...overrides,
});

/** A run as GitHub answers it, cut to what the guard reads. */
const run = (branch = 'feature/x') => ({
  id: 42,
  head_branch: branch,
  head_sha: 'a'.repeat(40),
  head_repository: { full_name: 'acme/app' },
});

const NO_TAG = { method: 'GET', url: `${API}/git/ref/tags%2Ffeature%2Fx`, status: 404, body: {} };

/** A run's pending deployment, as GitHub answers it. */
const pending = (name: string, id: number, canApprove: boolean) => ({
  environment: { id, name },
  wait_timer: 0,
  wait_timer_started_at: null,
  current_user_can_approve: canApprove,
  reviewers: [{ type: 'User', reviewer: { login: 'ada' } }],
});

describe('deployments, their statuses, environments and what a run waits on are reads of the whole repository', () => {
  test.each([
    [TOOL.listDeployments, {}, 'github.repo[acme/app].deployment.R'],
    [
      TOOL.listDeployments,
      { environment: 'production', ref: 'release-9' },
      'github.repo[acme/app].deployment.R',
    ],
    [
      TOOL.listDeploymentStatuses,
      { deployment_id: 5 },
      'github.repo[acme/app].deployment[5].deployment-status.R',
    ],
    [TOOL.listEnvironments, {}, 'github.repo[acme/app].environment.R'],
    [
      TOOL.listPendingDeployments,
      { run_id: 42 },
      'github.repo[acme/app].workflow[*].workflow-run[42].pending-deployment.R',
    ],
  ])('%s %o → %s', (tool, args, slice) => {
    expect(slices(tool, args)).toEqual([slice]);
  });

  test('a ref filter of the deployment listing is a filter, not a branch the mission must hold', () => {
    // The mission holds `main` only : a listing filtered on another branch still reads.
    expect(slices(TOOL.listDeployments, { ref: 'feature/y' }, branchesOf(['main']))).toEqual([
      'github.repo[acme/app].deployment.R',
    ]);
    expect(deniedOf(TOOL.listDeployments, { ref: 'a..b' })).toContain(
      "ref 'a..b' is not a branch, a tag or a commit",
    );
  });

  test('the deployment listing never returns a payload; the filters are sent as given', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/deployments\?/,
        body: [
          {
            id: 5,
            environment: 'production',
            ref: 'main',
            sha: 'b'.repeat(40),
            task: 'deploy',
            payload: { token: 'leaked' },
            creator: { login: 'ada' },
          },
        ],
      },
    ]);
    const result = await execute(
      TOOL.listDeployments,
      { environment: 'review/pr-12', ref: 'main' },
      fetch,
    );
    const url = new URL(fetch.calls[0]!.url);
    expect(url.searchParams.get('environment')).toBe('review/pr-12');
    expect(url.searchParams.get('ref')).toBe('main');
    expect(textOf(result)).not.toContain('leaked');
    expect(json(result)).toMatchObject({
      deployments: [{ id: 5, environment: 'production', ref: 'main', creator: 'ada' }],
    });
  });

  test('a deployment lists its statuses, newest first as GitHub gives them', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/deployments/5/statuses`,
        body: [{ id: 9, state: 'success', creator: { login: 'bot' }, log_url: 'https://x/log' }],
      },
    ]);
    const result = await execute(TOOL.listDeploymentStatuses, { deployment_id: 5 }, fetch);
    expect(json(result)).toEqual({
      deployment_id: 5,
      statuses: [{ id: 9, state: 'success', creator: 'bot', log_url: 'https://x/log' }],
    });
  });

  test('environments come with their required reviewers, wait timer and branch policy', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/environments\?|\/environments$/,
        body: {
          total_count: 3,
          environments: [
            {
              name: 'production',
              protection_rules: [
                {
                  type: 'required_reviewers',
                  prevent_self_review: true,
                  reviewers: [
                    { type: 'User', reviewer: { login: 'ada' } },
                    { type: 'Team', reviewer: { slug: 'ops', name: 'Ops' } },
                  ],
                },
                { type: 'wait_timer', wait_timer: 15 },
              ],
              deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
            },
            {
              name: 'staging',
              protection_rules: [],
              deployment_branch_policy: { protected_branches: true, custom_branch_policies: false },
            },
            { name: 'preview', deployment_branch_policy: null },
          ],
        },
      },
      {
        method: 'GET',
        url: /\/environments\/production\/deployment-branch-policies/,
        body: {
          branch_policies: [
            { name: 'release-*', type: 'branch' },
            { name: 'v*', type: 'tag' },
          ],
        },
      },
    ]);
    const result = await execute(TOOL.listEnvironments, {}, fetch);
    expect(json(result)).toEqual({
      total_count: 3,
      environments: [
        {
          name: 'production',
          required_reviewers: {
            reviewers: [
              { type: 'User', login: 'ada' },
              { type: 'Team', slug: 'ops', name: 'Ops' },
            ],
            prevent_self_review: true,
          },
          wait_timer_minutes: 15,
          branch_policy: {
            kind: 'name-patterns',
            patterns: [
              { name: 'release-*', type: 'branch' },
              { name: 'v*', type: 'tag' },
            ],
          },
        },
        {
          name: 'staging',
          required_reviewers: null,
          wait_timer_minutes: 0,
          branch_policy: { kind: 'protected-branches' },
        },
        {
          name: 'preview',
          required_reviewers: null,
          wait_timer_minutes: 0,
          branch_policy: { kind: 'any-branch' },
        },
      ],
    });
  });

  test('what a run waits on says, per environment, whether the key can approve it', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/actions/runs/42/pending_deployments`,
        body: [pending('production', 7, true), pending('eu', 8, false)],
      },
    ]);
    const result = await execute(TOOL.listPendingDeployments, { run_id: 42 }, fetch);
    expect(json(result)).toMatchObject({
      run_id: 42,
      waiting: [
        { environment: 'production', environment_id: 7, current_user_can_approve: true },
        { environment: 'eu', environment_id: 8, current_user_can_approve: false },
      ],
    });
  });
});

describe("a review acts on the run's branch, and names the environment it reviews", () => {
  test("the review is classified on the run's declared branch and the environment's name", () => {
    expect(slices(TOOL.reviewPendingDeployments, review())).toEqual([
      'github.repo[acme/app].branch[feature/x].environment-review[production].W',
    ]);
    expect(
      slices(TOOL.reviewPendingDeployments, review({ branch: 'main', environment: 'Prod EU' })),
    ).toEqual(['github.repo[acme/app].branch[main].environment-review[*].W']);
  });

  test("a review requires the run's branch, an environment, a verdict and a comment", () => {
    const { branch: _b, ...noBranch } = review();
    expect(deniedOf(TOOL.reviewPendingDeployments, noBranch)).toContain(
      "requires 'branch', the branch of the run",
    );
    const { environment: _e, ...noEnv } = review();
    expect(deniedOf(TOOL.reviewPendingDeployments, noEnv)).toContain("requires 'environment'");
    expect(deniedOf(TOOL.reviewPendingDeployments, review({ state: 'approve' }))).toContain(
      "requires 'state', 'approved' or 'rejected'",
    );
    expect(deniedOf(TOOL.reviewPendingDeployments, review({ comment: '  ' }))).toContain(
      "requires 'comment'",
    );
    expect(
      deniedOf(TOOL.reviewPendingDeployments, review({ environment: 'prod\u0000' })),
    ).toContain("'environment' must be an environment's name");
  });

  test("the key's owner, one of the reviewers, approves : only that environment's id is posted", async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/runs/42`, body: run() },
      NO_TAG,
      {
        method: 'GET',
        url: `${API}/actions/runs/42/pending_deployments`,
        body: [pending('staging', 6, true), pending('production', 7, true)],
      },
      { method: 'POST', url: `${API}/actions/runs/42/pending_deployments`, body: [] },
    ]);
    const result = await execute(TOOL.reviewPendingDeployments, review(), fetch);
    expect(result.isError ?? false).toBe(false);
    expect(JSON.parse(String(posts(fetch)[0]!.body))).toEqual({
      environment_ids: [7],
      state: 'approved',
      comment: 'Checks are green.',
    });
    expect(json(result)).toMatchObject({
      done: 'approved',
      environment: 'production',
      run_id: 42,
      branch: 'feature/x',
    });
  });

  test("a key whose owner is not one of the environment's reviewers is declined, naming it; nothing is posted", async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/runs/42`, body: run() },
      NO_TAG,
      {
        method: 'GET',
        url: `${API}/actions/runs/42/pending_deployments`,
        body: [pending('production', 7, false)],
      },
    ]);
    const result = await execute(
      TOOL.reviewPendingDeployments,
      review({ state: 'rejected' }),
      fetch,
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      "GitHub does not let the key's owner review the environment 'production' of run 42",
    );
    expect(posts(fetch)).toEqual([]);
  });

  test('an environment the run does not wait on is declined, naming those it waits on', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/runs/42`, body: run() },
      NO_TAG,
      {
        method: 'GET',
        url: `${API}/actions/runs/42/pending_deployments`,
        body: [pending('staging', 6, true)],
      },
    ]);
    const result = await execute(TOOL.reviewPendingDeployments, review(), fetch);
    expect(textOf(result)).toContain(
      "run 42 waits on no review of the environment 'production' (it waits on 'staging')",
    );
    expect(posts(fetch)).toEqual([]);
  });

  test('a run on another branch than the declared one is declined before its pending deployments are read', async () => {
    const fetch = mockFetch([{ method: 'GET', url: `${API}/actions/runs/42`, body: run('main') }]);
    const result = await execute(TOOL.reviewPendingDeployments, review(), fetch);
    expect(textOf(result)).toContain(
      "run 42 is on the branch 'main', not the declared branch 'feature/x'",
    );
    expect(fetch.calls.map((c) => c.url)).toEqual([`${API}/actions/runs/42`]);
  });
});

describe('the key asks Deployments in read and write ; a key without it is told to add it', () => {
  test('Deployments is read and write and serves the deployment reads and the review', () => {
    const deployments = GITHUB_TOKEN_PERMISSIONS.find((p) => p.name === 'Deployments');
    expect(deployments?.access).toBe('read-write');
    expect(deployments?.tools).toEqual([
      TOOL.listDeployments,
      TOOL.listDeploymentStatuses,
      TOOL.reviewPendingDeployments,
    ]);
  });

  test("the connect guide's token link asks Deployments write", () => {
    expect(new URL(GITHUB_NEW_TOKEN_URL).searchParams.get('deployments')).toBe('write');
  });

  test('a review refused by GitHub for the missing permission names Deployments: Read and write', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/runs/42`, body: run() },
      NO_TAG,
      {
        method: 'GET',
        url: `${API}/actions/runs/42/pending_deployments`,
        body: [pending('production', 7, true)],
      },
      {
        method: 'POST',
        url: `${API}/actions/runs/42/pending_deployments`,
        status: 403,
        body: { message: 'Resource not accessible by personal access token' },
      },
    ]);
    const refused = execute(TOOL.reviewPendingDeployments, review(), fetch);
    await expect(refused).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 403 });
    await expect(refused).rejects.toThrow(/Add Deployments: Read and write to the token at GitHub/);
  });

  test('a deployment listing refused for the missing permission names Deployments', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/deployments/,
        status: 403,
        body: { message: 'Resource not accessible by personal access token' },
      },
    ]);
    await expect(execute(TOOL.listDeployments, {}, fetch)).rejects.toThrow(
      /Add Deployments: Read and write/,
    );
  });
});
