/**
 * Re-run, cancel and start my workflows (intent let-my-agent-build-and-debug-my-ci,
 * risk model §7.2bis) : each act on the branch it runs on, which the mission must
 * hold ; a re-run or a cancel is declined unless the run is on the branch it was
 * checked on ; a key without Actions write is told to add it.
 * Every request is answered by `mockFetch` ; no test reaches GitHub.
 */
import { describe, expect, test } from 'vitest';

import { serializeSlice, type Resource } from '@vaubaan/plugin-sdk';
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

function slices(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = HELD,
): string[] {
  const outcome = classifyGithub(tool, { ...repo, ...args }, resources);
  if (!('slices' in outcome)) throw new Error(outcome.denied);
  return outcome.slices.map(serializeSlice);
}

function deniedOf(tool: string, args: Record<string, unknown>): string {
  const outcome = classifyGithub(tool, { ...repo, ...args }, HELD);
  if (!('denied' in outcome)) throw new Error('expected a refusal');
  return outcome.denied;
}

describe('each act names the branch it runs on, a segment the host checks against the mission', () => {
  test.each([
    [
      TOOL.runWorkflow,
      { workflow_id: 'deploy.yml', ref: 'feature/x' },
      'github.repo[acme/app].branch[feature/x].workflow-dispatch[deploy.yml].W',
    ],
    [
      TOOL.runWorkflow,
      { workflow_id: 7 },
      'github.repo[acme/app].branch[main].workflow-dispatch[7].W',
    ],
    [
      TOOL.rerunWorkflowRun,
      { run_id: 42, branch: 'feature/x' },
      'github.repo[acme/app].branch[feature/x].run-rerun[42].W',
    ],
    [
      TOOL.rerunFailedJobs,
      { run_id: 42, branch: 'main' },
      'github.repo[acme/app].branch[main].run-rerun[42].W',
    ],
    [
      TOOL.cancelWorkflowRun,
      { run_id: 42, branch: 'feature/x' },
      'github.repo[acme/app].branch[feature/x].run-cancel[42].W',
    ],
  ])('%s %o → %s', (tool, args, slice) => {
    expect(slices(tool, args)).toEqual([slice]);
  });

  test('a start without ref runs on the default branch, refused when the mission does not hold it', () => {
    expect(slices(TOOL.runWorkflow, { workflow_id: 'ci.yml' })).toEqual([
      'github.repo[acme/app].branch[main].workflow-dispatch[ci.yml].W',
    ]);
    const outcome = classifyGithub(
      TOOL.runWorkflow,
      { ...repo, workflow_id: 'ci.yml' },
      branchesOf(['feature/x']).map((r) => ({ ...r, metadata: { ...r.metadata, default: false } })),
    );
    expect('denied' in outcome && outcome.denied).toContain(
      "'ref' is omitted, so the call acts on the default branch of acme/app, which this mission does not hold",
    );
  });

  test('a start on a commit or on a ref spelling is refused for want of a branch to check', () => {
    expect(deniedOf(TOOL.runWorkflow, { workflow_id: 'ci.yml', ref: 'a'.repeat(40) })).toContain(
      "'ref' must be a branch name",
    );
    expect(
      deniedOf(TOOL.runWorkflow, { workflow_id: 'ci.yml', ref: 'refs/tags/v1.0.0' }),
    ).toContain('must be a branch name such as');
  });

  test('a start checks its workflow and inputs : a name, at most 25 inputs, scalar values', () => {
    expect(deniedOf(TOOL.runWorkflow, {})).toContain("requires 'workflow_id'");
    expect(deniedOf(TOOL.runWorkflow, { workflow_id: '../ci.yml' })).toContain('workflow_id');
    const many = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`in${i}`, 'x']));
    for (const inputs of [many, { 'bad name': 'x' }, { nested: { a: 1 } }, ['x']]) {
      expect(deniedOf(TOOL.runWorkflow, { workflow_id: 'ci.yml', inputs })).toContain(
        "requires 'inputs' to be an object",
      );
    }
  });

  test("a re-run or a cancel requires the run's branch, as get_workflow_run answers it", () => {
    for (const tool of [TOOL.rerunWorkflowRun, TOOL.rerunFailedJobs, TOOL.cancelWorkflowRun]) {
      expect(deniedOf(tool, { run_id: 42 })).toContain("requires 'branch', the branch of the run");
      expect(deniedOf(tool, { run_id: 42, branch: 'heads/main' })).toContain('not a ref');
      expect(deniedOf(tool, { branch: 'main' })).toContain("requires 'run_id'");
    }
    expect(
      deniedOf(TOOL.rerunWorkflowRun, { run_id: 42, branch: 'main', enable_debug_logging: 'y' }),
    ).toContain("'enable_debug_logging' must be true or false");
  });
});

/** A run as GitHub answers it, cut to what the guard reads. */
const run = (overrides: Record<string, unknown> = {}) => ({
  id: 42,
  head_branch: 'feature/x',
  head_sha: 'a'.repeat(40),
  head_repository: { full_name: 'acme/app' },
  ...overrides,
});

const NO_TAG = { method: 'GET', url: `${API}/git/ref/tags%2Ffeature%2Fx`, status: 404, body: {} };

async function execute(tool: string, args: Record<string, unknown>, fetch: MockFetch) {
  return githubPlugin.execute(executeCtx(fetch, HELD), tool, { ...repo, ...args });
}

const posts = (fetch: MockFetch) => fetch.calls.filter((c) => c.method === 'POST');

describe('a start sends the branch fully spelt, so a tag of the same name never runs', () => {
  test('run_workflow posts the dispatch on refs/heads/<branch> with the inputs as given', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${API}/actions/workflows/deploy.yml/dispatches`, status: 204 },
    ]);
    const result = await execute(
      TOOL.runWorkflow,
      { workflow_id: 'deploy.yml', ref: 'feature/x', inputs: { dry_run: true, target: 'x' } },
      fetch,
    );
    expect(JSON.parse(String(fetch.calls[0]!.body))).toEqual({
      ref: 'refs/heads/feature/x',
      inputs: { dry_run: true, target: 'x' },
    });
    expect(json(result)).toMatchObject({ done: 'started', branch: 'feature/x' });
  });

  test('a workflow without a workflow_dispatch trigger is declined in GitHub’s words, not as a rejected key', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: `${API}/actions/workflows/ci.yml/dispatches`,
        status: 422,
        body: { message: "Workflow does not have 'workflow_dispatch' trigger" },
      },
    ]);
    const result = await execute(TOOL.runWorkflow, { workflow_id: 'ci.yml' }, fetch);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      "GitHub declined it (422: “Workflow does not have 'workflow_dispatch' trigger”); nothing done.",
    );
  });
});

describe('a re-run or a cancel acts only on a run of the branch it was checked on', () => {
  test.each([
    [TOOL.rerunWorkflowRun, `${API}/actions/runs/42/rerun`],
    [TOOL.rerunFailedJobs, `${API}/actions/runs/42/rerun-failed-jobs`],
    [TOOL.cancelWorkflowRun, `${API}/actions/runs/42/cancel`],
  ])('%s reads the run, then posts %s', async (tool, url) => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/runs/42`, body: run() },
      NO_TAG,
      { method: 'POST', url, status: 201 },
    ]);
    const result = await execute(tool, { run_id: 42, branch: 'feature/x' }, fetch);
    expect(result.isError ?? false).toBe(false);
    expect(posts(fetch).map((c) => c.url)).toEqual([url]);
    expect(json(result)).toMatchObject({ branch: 'feature/x', run_id: 42 });
  });

  test('a run on another branch is declined, naming its branch ; nothing is posted', async () => {
    const fetch = mockFetch([{ method: 'GET', url: `${API}/actions/runs/42`, body: run() }]);
    const result = await execute(TOOL.rerunWorkflowRun, { run_id: 42, branch: 'main' }, fetch);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      "github__rerun_workflow_run: run 42 is on the branch 'feature/x', not the declared branch 'main'; nothing done. Call again with branch 'feature/x'.",
    );
    expect(posts(fetch)).toEqual([]);
  });

  test("a fork's run names no branch of the repository : declined", async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/actions/runs/42`,
        body: run({ head_repository: { full_name: 'mallory/app' } }),
      },
    ]);
    const result = await execute(
      TOOL.cancelWorkflowRun,
      { run_id: 42, branch: 'feature/x' },
      fetch,
    );
    expect(textOf(result)).toContain('was made from the repository mallory/app');
    expect(posts(fetch)).toEqual([]);
  });

  test('a run without a head branch is declined', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/runs/42`, body: run({ head_branch: null }) },
    ]);
    const result = await execute(TOOL.rerunFailedJobs, { run_id: 42, branch: 'feature/x' }, fetch);
    expect(textOf(result)).toContain('names no branch');
    expect(posts(fetch)).toEqual([]);
  });

  test("a tag of the branch's name makes the run's branch unknowable : declined", async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/runs/42`, body: run() },
      {
        method: 'GET',
        url: `${API}/git/ref/tags%2Ffeature%2Fx`,
        body: { ref: 'refs/tags/feature/x' },
      },
    ]);
    const result = await execute(TOOL.rerunWorkflowRun, { run_id: 42, branch: 'feature/x' }, fetch);
    expect(textOf(result)).toContain("'feature/x' is a tag of acme/app as well as a branch");
    expect(posts(fetch)).toEqual([]);
  });

  test('a finished run GitHub will not cancel is declined in its words', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/runs/42`, body: run() },
      NO_TAG,
      {
        method: 'POST',
        url: `${API}/actions/runs/42/cancel`,
        status: 409,
        body: { message: 'Cannot cancel a workflow run that is completed.' },
      },
    ]);
    const result = await execute(
      TOOL.cancelWorkflowRun,
      { run_id: 42, branch: 'feature/x' },
      fetch,
    );
    expect(textOf(result)).toContain('GitHub declined it (409: “Cannot cancel a workflow run');
  });
});

describe('the key asks Actions in read and write ; a key without it is told to add it', () => {
  test('Actions is read and write, and serves the four acts', () => {
    const actions = GITHUB_TOKEN_PERMISSIONS.find((p) => p.name === 'Actions');
    expect(actions?.access).toBe('read-write');
    expect(actions?.tools).toEqual(
      expect.arrayContaining([
        TOOL.runWorkflow,
        TOOL.rerunWorkflowRun,
        TOOL.rerunFailedJobs,
        TOOL.cancelWorkflowRun,
      ]),
    );
  });

  test("the connect guide's token link asks Actions write", () => {
    expect(new URL(GITHUB_NEW_TOKEN_URL).searchParams.get('actions')).toBe('write');
  });

  test('a re-run refused by GitHub for the missing permission names Actions: Read and write', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/runs/42`, body: run() },
      NO_TAG,
      {
        method: 'POST',
        url: `${API}/actions/runs/42/rerun`,
        status: 403,
        body: { message: 'Resource not accessible by personal access token' },
      },
    ]);
    const refused = execute(TOOL.rerunWorkflowRun, { run_id: 42, branch: 'feature/x' }, fetch);
    await expect(refused).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 403 });
    await expect(refused).rejects.toThrow(
      /Add Actions: Read and write to the token at GitHub .* the same token keeps working, no reconnection/,
    );
  });
});
