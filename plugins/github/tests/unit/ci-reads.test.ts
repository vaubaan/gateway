/**
 * Debug a failing run without leaving the mission (intent
 * let-my-agent-build-and-debug-my-ci) : one run, the runs of a commit or an
 * event, the statuses of a commit — each a read under `read-meta`, each
 * served by a token permission, and a 403 for a permission the token lacks
 * names it. Check runs and their annotations are not here : GitHub's Checks
 * API takes no fine-grained token.
 * Every request is answered by `mockFetch` ; no test reaches GitHub.
 */
import { describe, expect, test } from 'vitest';

import { serializeSlice } from '@vaubaan/plugin-sdk';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';

import { classifyGithub } from '../../src/classify.ts';
import { GITHUB_TOKEN_PERMISSIONS } from '../../src/permissions.ts';
import { TOOL, githubCredential, githubPlugin } from '../../src/index.ts';
import { appRepo, executeCtx } from './fixtures.ts';

const repo = { owner: 'acme', repo: 'app' };
const API = 'https://api.github.com/repos/acme/app';
const SHA = 'a'.repeat(40);
const OWNER_PROFILE = { login: 'octocat', avatar_url: 'https://x', events_url: 'https://y' };

const json = (r: { content: readonly unknown[] }): unknown =>
  JSON.parse((r.content[0] as { text: string }).text);

/** A run as GitHub answers it : the repository twice, the actor's profile, a dozen URLs. */
const RUN = {
  id: 42,
  name: 'CI',
  display_title: 'fix: the build',
  workflow_id: 7,
  path: '.github/workflows/ci.yml',
  run_number: 118,
  run_attempt: 2,
  event: 'push',
  status: 'completed',
  conclusion: 'failure',
  head_branch: 'feature/x',
  head_sha: SHA,
  head_commit: { id: SHA, message: 'fix: the build', tree_id: 't', author: { name: 'A' } },
  pull_requests: [{ number: 12, url: 'https://u', head: {}, base: {} }],
  check_suite_id: 5,
  check_suite_url: 'https://cs',
  created_at: '2026-12-07T10:00:00Z',
  run_started_at: '2026-12-07T10:01:00Z',
  updated_at: '2026-12-07T10:09:00Z',
  html_url: 'https://github.com/acme/app/actions/runs/42',
  actor: OWNER_PROFILE,
  triggering_actor: OWNER_PROFILE,
  repository: { id: 1, full_name: 'acme/app', owner: OWNER_PROFILE },
  head_repository: { id: 1, full_name: 'acme/app', owner: OWNER_PROFILE },
  jobs_url: 'https://j',
  logs_url: 'https://l',
};

const RUN_READ = {
  id: 42,
  name: 'CI',
  display_title: 'fix: the build',
  workflow_id: 7,
  path: '.github/workflows/ci.yml',
  run_number: 118,
  run_attempt: 2,
  event: 'push',
  status: 'completed',
  conclusion: 'failure',
  head_branch: 'feature/x',
  head_sha: SHA,
  head_commit: { id: SHA, message: 'fix: the build' },
  pull_requests: [12],
  created_at: '2026-12-07T10:00:00Z',
  run_started_at: '2026-12-07T10:01:00Z',
  updated_at: '2026-12-07T10:09:00Z',
  html_url: 'https://github.com/acme/app/actions/runs/42',
};

async function call(tool: string, args: Record<string, unknown>, fetch = mockFetch([])) {
  return { result: await githubPlugin.execute(executeCtx(fetch), tool, args), fetch };
}

const queryOf = (url: string) => Object.fromEntries(new URL(url).searchParams);

describe('get_workflow_run and list_workflow_runs — a run, and the runs of a commit or an event', () => {
  test('get_workflow_run returns one run with its attempt, head branch, head commit, event and conclusion', async () => {
    const fetch = mockFetch([{ method: 'GET', url: `${API}/actions/runs/42`, body: RUN }]);
    const { result } = await call(TOOL.getWorkflowRun, { ...repo, run_id: 42 }, fetch);
    expect(json(result)).toEqual(RUN_READ);
  });

  test('list_workflow_runs filters by head commit and by event as well as by branch and workflow', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/actions\/workflows\/ci\.yml\/runs\?/,
        body: { total_count: 1, workflow_runs: [RUN] },
      },
    ]);
    const { result } = await call(
      TOOL.listWorkflowRuns,
      {
        ...repo,
        workflow_id: 'ci.yml',
        branch: 'feature/x',
        head_sha: SHA,
        event: 'push',
        per_page: 5,
        page: 2,
      },
      fetch,
    );
    expect(queryOf(fetch.calls[0]!.url)).toEqual({
      branch: 'feature/x',
      head_sha: SHA,
      event: 'push',
      per_page: '5',
      page: '2',
    });
    expect(json(result)).toEqual({ total_count: 1, workflow_runs: [RUN_READ] });
  });

  test('the runs of a commit, every workflow : the repository listing with head_sha', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: /\/actions\/runs\?head_sha=/, body: { workflow_runs: [] } },
    ]);
    await call(TOOL.listWorkflowRuns, { ...repo, head_sha: SHA }, fetch);
    expect(new URL(fetch.calls[0]!.url).pathname).toBe('/repos/acme/app/actions/runs');
  });

  test.each([
    [{ head_sha: 'HEAD' }, 'head_sha'],
    [{ head_sha: SHA.slice(0, 7) }, 'head_sha'],
    [{ head_sha: SHA.toUpperCase() }, 'head_sha'],
    [{ event: 'Push' }, 'event'],
    [{ event: 'push&branch=main' }, 'event'],
    [{ per_page: 101 }, 'per_page'],
  ])('%o is refused before any request', async (extra, key) => {
    const { result, fetch } = await call(TOOL.listWorkflowRuns, { ...repo, ...extra });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain(`'${key}'`);
    expect(fetch.calls).toHaveLength(0);
  });
});

describe("list_commit_statuses — a commit's statuses and their combined state", () => {
  test('the combined state and the latest status of each context', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/commits/main/status`,
        body: {
          state: 'failure',
          sha: SHA,
          total_count: 1,
          repository: { full_name: 'acme/app', owner: OWNER_PROFILE },
          statuses: [
            {
              id: 1,
              context: 'ci/external',
              state: 'failure',
              description: 'Build failed',
              target_url: 'https://ci.example/1',
              created_at: '2026-12-07T10:00:00Z',
              updated_at: '2026-12-07T10:05:00Z',
              creator: OWNER_PROFILE,
            },
          ],
        },
      },
    ]);
    const { result } = await call(TOOL.listCommitStatuses, { ...repo, ref: 'main' }, fetch);
    expect(json(result)).toEqual({
      state: 'failure',
      sha: SHA,
      total_count: 1,
      statuses: [
        {
          context: 'ci/external',
          state: 'failure',
          description: 'Build failed',
          target_url: 'https://ci.example/1',
          created_at: '2026-12-07T10:00:00Z',
          updated_at: '2026-12-07T10:05:00Z',
        },
      ],
    });
  });

  test("a call without 'ref' is refused before any request", async () => {
    const { result, fetch } = await call(TOOL.listCommitStatuses, { ...repo });
    expect(result.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('each is a read beside the runs, under the repository', () => {
  const slices = (tool: string, args: Record<string, unknown>) => {
    const outcome = classifyGithub(tool, { ...repo, ...args }, [appRepo]);
    if (!('slices' in outcome)) throw new Error(outcome.denied);
    return outcome.slices.map(serializeSlice);
  };

  test.each([
    [TOOL.getWorkflowRun, { run_id: 42 }, 'github.repo[acme/app].workflow[*].workflow-run[42].R'],
    [TOOL.listCommitStatuses, { ref: 'main' }, 'github.repo[acme/app].commit-status[main].R'],
    [TOOL.listCommitStatuses, { ref: 'feature/ü' }, 'github.repo[acme/app].commit-status[*].R'],
  ])('%s %o → %s', (tool, args, slice) => {
    expect(slices(tool, args)).toEqual([slice]);
  });
});

describe('the token guide asks Commit statuses read, mapped to its tool', () => {
  const permission = (name: string) => GITHUB_TOKEN_PERMISSIONS.find((p) => p.name === name);

  test('Commit statuses (read) serves the statuses of a commit', () => {
    expect(permission('Commit statuses')).toEqual({
      name: 'Commit statuses',
      access: 'read',
      tools: [TOOL.listCommitStatuses],
    });
  });

  test('Actions serves one run as it serves the runs (read and write since the CI acts)', () => {
    expect(permission('Actions')?.tools).toContain(TOOL.getWorkflowRun);
    expect(permission('Actions')?.access).toBe('read-write');
  });

  test('no permission is Checks : the Checks API takes no fine-grained token', () => {
    expect(permission('Checks')).toBeUndefined();
  });

  test('the connect guide lists them', () => {
    const guide = githubCredential.guide?.permissions.map((p) => p.name) ?? [];
    expect(guide).toEqual(expect.arrayContaining(['Commit statuses']));
  });
});

describe('a token without the permission : the refused call names what to add, on the same token', () => {
  const forbidden = (path: string) =>
    mockFetch([
      {
        method: 'GET',
        url: (url: string) => new URL(url).pathname === `/repos/acme/app${path}`,
        status: 403,
        body: {
          message: 'Resource not accessible by personal access token',
          documentation_url: 'https://docs.github.com/rest',
        },
      },
    ]);

  test.each([
    [TOOL.listCommitStatuses, { ref: SHA }, `/commits/${SHA}/status`, 'Commit statuses: Read-only'],
    [TOOL.getWorkflowRun, { run_id: 42 }, '/actions/runs/42', 'Actions: Read and write'],
  ])('%s → add %s', async (tool, args, path, permission) => {
    const refused = githubPlugin.execute(executeCtx(forbidden(path)), tool, { ...repo, ...args });
    await expect(refused).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 403 });
    const message = await refused.then(
      () => '',
      (e: unknown) => (e as Error).message,
    );
    expect(message).toContain(
      `${tool} was refused by GitHub for a permission the account's token lacks`,
    );
    expect(message).toContain(
      `Add ${permission} to the token at GitHub — Settings › Developer settings › Fine-grained tokens › the token › Edit`,
    );
    expect(message).toContain('the same token keeps working, no reconnection');
  });

  test('a 403 for another reason names no permission', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/status$/,
        status: 403,
        body: { message: 'API rate limit exceeded' },
      },
    ]);
    const refused = githubPlugin.execute(executeCtx(fetch), TOOL.listCommitStatuses, {
      ...repo,
      ref: 'main',
    });
    await expect(refused).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 403 });
    await expect(refused).rejects.toThrow(
      /^github rejected the credential: API rate limit exceeded/,
    );
  });
});
