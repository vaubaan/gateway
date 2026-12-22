/**
 * The guards of the github readers, proved on the SDK 6 path (lot 7, step 17b): each
 * property a 5.x classifier test proved, now checked on `parts()` and, where the value is
 * sent, on `execute`, which reads the call with the same reader (`readGithubCall`). A call
 * the reader refuses is declined by `parts()` and refused by `execute` with the same
 * sentence, before any request.
 */
import { describe, expect, test } from 'vitest';

import type { PartsOutcome, Resource } from '@vaubaan/plugin-sdk';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';

import { MAX_ASSET_BYTES } from '../../src/release-call.ts';
import { ACTION, githubPlugin, partsOfGithub, TOOL } from '../../src/index.ts';
import { branchesOf, executeCtx } from './fixtures.ts';

const repo = { owner: 'acme', repo: 'app' };
const API = 'https://api.github.com/repos/acme/app';
const HELD = branchesOf(['main', 'feature/x']);
/** The account, as the host gives it: its one repository on the form. */
const ACCOUNT = { fields: { repository: 'acme/app' } };

const partsOf = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = HELD,
): PartsOutcome => partsOfGithub(tool, { ...repo, ...args }, resources, ACCOUNT);

function declinedOf(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = HELD,
): string {
  const outcome = partsOf(tool, args, resources);
  if (!('declined' in outcome))
    throw new Error(`expected a decline, got ${JSON.stringify(outcome)}`);
  return outcome.declined;
}

/** The sentence `execute` answers for a decline of the reader: led by the tool's name. */
function asExecuteSays(tool: string, declined: string): string {
  const lead = `tool '${tool}' `;
  if (declined.startsWith(lead)) return `${tool} ${declined.slice(lead.length)}`;
  return declined.startsWith(tool) ? declined : `${tool}: ${declined}`;
}

/**
 * Runs `execute` with no route at all: the call is refused with exactly the sentence of
 * `parts()`'s decline, and nothing is sent.
 */
async function expectRefusedAsDeclined(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = HELD,
): Promise<void> {
  const declined = declinedOf(tool, args, resources);
  const fetch = mockFetch([]);
  const result = await githubPlugin.execute(executeCtx(fetch, resources), tool, {
    ...repo,
    ...args,
  });
  expect(result.isError, `${tool} ${JSON.stringify(args)}`).toBe(true);
  expect((result.content[0] as { text: string }).text).toBe(asExecuteSays(tool, declined));
  expect(fetch.calls).toEqual([]);
}

describe('a workflow file is a workflow file whatever its case', () => {
  test('a delete of .GitHub/Workflows/CI.YAML carries the workflow action beside the write', () => {
    const outcome = partsOf(TOOL.deleteFile, {
      branch: 'feature/x',
      path: '.GitHub/Workflows/CI.YAML',
      message: 'm',
      sha: 'd',
    });
    expect(outcome).toEqual({
      parts: [
        { type: 'branch', resource: 'acme/app:feature/x', action: ACTION.branchWrite },
        { type: 'branch', resource: 'acme/app:feature/x', action: ACTION.workflowWriteViaFile },
      ],
    });
  });
});

describe('an issue or a pull request edit with a malformed field is declined, nothing sent', () => {
  const issueCases: [string, Record<string, unknown>, string][] = [
    ['neither title nor body', {}, "requires 'title', 'body' or 'type'"],
    ['a blank title', { title: '  ' }, "'title' must be 1 to 256"],
    ['a title over 256 characters', { title: 'x'.repeat(257) }, "'title' must be 1 to 256"],
    ['a multi-line title', { title: 'a\nb' }, "'title' must be 1 to 256"],
    ['a body that is not text', { body: 7 }, "'body' must be text"],
    ['a body over 65536 characters', { body: 'x'.repeat(65537) }, "'body' must be text"],
    ['a blank type', { type: ' ' }, "'type' must be an issue type name"],
    ['a type that is not a name', { type: { value: 'Bug' } }, "'type' must be an issue type name"],
  ];
  test.each(issueCases)('update_issue with %s is declined by parts()', (_label, fields, reason) => {
    expect(declinedOf(TOOL.updateIssue, { issue_number: 1, ...fields })).toContain(reason);
  });
  test.each(issueCases)('update_issue with %s is refused by execute', async (_label, fields) => {
    await expectRefusedAsDeclined(TOOL.updateIssue, { issue_number: 1, ...fields });
  });

  const pullCases: [string, Record<string, unknown>, string][] = [
    ['no field to change', {}, "requires 'title', 'body', 'base' or 'draft'"],
    ['a blank title', { title: '  ' }, "'title' must be 1 to 256"],
    ['a body over 65536 characters', { body: 'x'.repeat(65537) }, "'body' must be text"],
    ['a draft that is not a boolean', { draft: 'false' }, "'draft' must be true"],
    ['a base that is not a branch name', { base: 'a..b' }, "branch 'a..b' is not a branch name"],
  ];
  test.each(pullCases)(
    'update_pull_request with %s is declined by parts()',
    (_label, fields, reason) => {
      expect(declinedOf(TOOL.updatePullRequest, { pull_number: 1, ...fields })).toContain(reason);
    },
  );
  test.each(pullCases)('update_pull_request with %s is refused by execute', async (_l, fields) => {
    await expectRefusedAsDeclined(TOOL.updatePullRequest, { pull_number: 1, ...fields });
  });
});

describe("the repository a call names is the account's, or no resource of it", () => {
  test("a well-formed repository other than the account's is an unknown resource, nothing sent", async () => {
    expect(partsOfGithub(TOOL.listBranches, { owner: 'acme', repo: 'lib' }, HELD, ACCOUNT)).toEqual(
      {
        declined: "'acme/lib' is not a known repository",
        unknown: { type: 'repository', ref: 'acme/lib' },
      },
    );
    const fetch = mockFetch([]);
    const result = await githubPlugin.execute(executeCtx(fetch, HELD), TOOL.listBranches, {
      owner: 'acme',
      repo: 'lib',
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toBe(
      "github__list_branches: 'acme/lib' is not a known repository",
    );
    expect(fetch.calls).toEqual([]);
  });

  test("the account's repository, case aside, is the root in the account's spelling, and is sent so", async () => {
    expect(partsOfGithub(TOOL.listBranches, { owner: 'ACME', repo: 'App' }, HELD, ACCOUNT)).toEqual(
      {
        parts: [{ type: 'repository', resource: 'acme/app', action: ACTION.readRepository }],
      },
    );
    const fetch = mockFetch([{ method: 'GET', url: /\/branches/, body: [] }]);
    await githubPlugin.execute(executeCtx(fetch, HELD), TOOL.listBranches, {
      owner: 'ACME',
      repo: 'App',
    });
    expect(fetch.calls.length).toBeGreaterThan(0);
    for (const call of fetch.calls) expect(call.url.startsWith(`${API}/`)).toBe(true);
  });
});

describe("an artifact call is on the run's branch, and names a file, never a folder", () => {
  const tools = [
    [TOOL.listRunArtifacts, { run_id: 42 }],
    [TOOL.readArtifact, { artifact_id: 11 }],
    [TOOL.deleteArtifact, { artifact_id: 11 }],
  ] as const;

  test("each is declined without the run's branch, or with a ref where a branch is asked", () => {
    for (const [tool, args] of tools) {
      expect(declinedOf(tool, args)).toContain("requires 'branch', the branch of the run");
      expect(declinedOf(tool, { ...args, branch: 'refs/heads/main' })).toContain('not a ref');
    }
    expect(declinedOf(TOOL.readArtifact, { branch: 'main' })).toContain("requires 'artifact_id'");
    expect(declinedOf(TOOL.listRunArtifacts, { branch: 'main' })).toContain("requires 'run_id'");
    expect(
      declinedOf(TOOL.readArtifact, { artifact_id: 11, branch: 'main', path: 'dir/' }),
    ).toContain("'path' must be the name of a file of the artifact");
  });

  test('execute refuses the same calls with the same sentence, nothing downloaded', async () => {
    for (const [tool, args] of tools) {
      await expectRefusedAsDeclined(tool, args);
      await expectRefusedAsDeclined(tool, { ...args, branch: 'refs/heads/main' });
    }
    await expectRefusedAsDeclined(TOOL.readArtifact, { branch: 'main' });
    await expectRefusedAsDeclined(TOOL.listRunArtifacts, { branch: 'main' });
    await expectRefusedAsDeclined(TOOL.readArtifact, {
      artifact_id: 11,
      branch: 'main',
      path: 'dir/',
    });
  });
});

describe('a CI act names the branch it acts on', () => {
  test('a start without ref is on the branch the account marks default, declined when none shown is', async () => {
    expect(partsOf(TOOL.runWorkflow, { workflow_id: 'ci.yml' })).toEqual({
      parts: [{ type: 'branch', resource: 'acme/app:main', action: ACTION.workflowStart }],
    });
    const unmarked = branchesOf(['feature/x']);
    expect(declinedOf(TOOL.runWorkflow, { workflow_id: 'ci.yml' }, unmarked)).toBe(
      "'acme/app' is not a known branch",
    );
    await expectRefusedAsDeclined(TOOL.runWorkflow, { workflow_id: 'ci.yml' }, unmarked);
  });

  // The three readers of the default branch (call.ts merge base, call.ts readAt, ci-act.ts
  // readStartRef) and the five tools they serve: none marked is an unknown branch, which the
  // gateway answers as a default branch outside the mission (P852).
  test.each([
    [TOOL.mergePullRequest, { pull_number: 7, head: 'feature/x' }],
    [TOOL.listCommits, {}],
    [TOOL.getFileContents, { path: 'README.md' }],
    [TOOL.createRelease, { tag_name: 'v1' }],
    [TOOL.runWorkflow, { workflow_id: 'ci.yml' }],
  ] as const)(
    '%s on a default branch none of the branches shown is marked as is an unknown branch, the decline of a branch outside the mission',
    async (tool, args) => {
      const unmarked = branchesOf(['feature/x']);
      expect(partsOf(tool, args, unmarked)).toEqual({
        declined: "'acme/app' is not a known branch",
        unknown: { type: 'branch', ref: 'acme/app' },
      });
      await expectRefusedAsDeclined(tool, args, unmarked);
    },
  );

  test('a start without ref posts the dispatch on the default branch parts judged', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${API}/actions/workflows/ci.yml/dispatches`, status: 204 },
    ]);
    await githubPlugin.execute(executeCtx(fetch, HELD), TOOL.runWorkflow, {
      ...repo,
      workflow_id: 'ci.yml',
    });
    expect(JSON.parse(String(fetch.calls[0]!.body))).toMatchObject({ ref: 'refs/heads/main' });
  });

  test('a start on a commit or on a refs/tags/... spelling is declined, nothing posted', async () => {
    expect(declinedOf(TOOL.runWorkflow, { workflow_id: 'ci.yml', ref: 'a'.repeat(40) })).toContain(
      "'ref' must be a branch name",
    );
    expect(
      declinedOf(TOOL.runWorkflow, { workflow_id: 'ci.yml', ref: 'refs/tags/v1.0.0' }),
    ).toContain('must be a branch name such as');
    await expectRefusedAsDeclined(TOOL.runWorkflow, { workflow_id: 'ci.yml', ref: 'a'.repeat(40) });
    await expectRefusedAsDeclined(TOOL.runWorkflow, {
      workflow_id: 'ci.yml',
      ref: 'refs/tags/v1.0.0',
    });
  });

  test("a re-run or a cancel is declined without the run's branch, nothing posted", async () => {
    for (const tool of [TOOL.rerunWorkflowRun, TOOL.rerunFailedJobs, TOOL.cancelWorkflowRun]) {
      expect(declinedOf(tool, { run_id: 42 })).toContain(
        "requires 'branch', the branch of the run",
      );
      expect(declinedOf(tool, { run_id: 42, branch: 'heads/main' })).toContain('not a ref');
      expect(declinedOf(tool, { branch: 'main' })).toContain("requires 'run_id'");
      await expectRefusedAsDeclined(tool, { run_id: 42 });
      await expectRefusedAsDeclined(tool, { run_id: 42, branch: 'heads/main' });
      await expectRefusedAsDeclined(tool, { branch: 'main' });
    }
  });
});

describe("a deployment review names the run's branch, the environment, a verdict and a comment", () => {
  const review = (overrides: Record<string, unknown> = {}) => ({
    run_id: 42,
    branch: 'feature/x',
    environment: 'production',
    state: 'approved',
    comment: 'Checks are green.',
    ...overrides,
  });
  const cases: [string, Record<string, unknown>, string][] = [
    ['no branch', review({ branch: undefined }), "requires 'branch', the branch of the run"],
    ['no environment', review({ environment: undefined }), "requires 'environment'"],
    ['a verdict GitHub does not take', review({ state: 'approve' }), "requires 'state'"],
    ['a blank comment', review({ comment: '  ' }), "requires 'comment'"],
    [
      'an environment holding NUL',
      review({ environment: 'prod\u0000' }),
      "'environment' must be an environment's name",
    ],
  ];
  test('a full review splits on the branch', () => {
    expect(partsOf(TOOL.reviewPendingDeployments, review())).toEqual({
      parts: [{ type: 'branch', resource: 'acme/app:feature/x', action: ACTION.deploymentReview }],
    });
  });
  test.each(cases)('a review with %s is declined by parts()', (_label, args, reason) => {
    expect(declinedOf(TOOL.reviewPendingDeployments, args)).toContain(reason);
  });
  test.each(cases)('a review with %s is refused by execute, nothing posted', async (_l, args) => {
    await expectRefusedAsDeclined(TOOL.reviewPendingDeployments, args);
  });
});

describe('a release edit changes something, never re-drafts, and declares what it is cut from', () => {
  const at = { release_id: 3, target_commitish: 'main' };

  test('an edit that changes nothing is declined for that reason, not split into no part', async () => {
    expect(declinedOf(TOOL.updateRelease, at)).toContain(
      "requires at least one of 'name', 'body', 'prerelease', 'draft'",
    );
    await expectRefusedAsDeclined(TOOL.updateRelease, at);
  });

  test('a published release is not made a draft again', async () => {
    expect(declinedOf(TOOL.updateRelease, { ...at, draft: true })).toContain(
      "takes 'draft' only as false",
    );
    await expectRefusedAsDeclined(TOOL.updateRelease, { ...at, draft: true });
  });

  test('the target_commitish is required, a branch name or a full commit SHA', async () => {
    expect(declinedOf(TOOL.updateRelease, { release_id: 3, body: 'x' })).toContain(
      "requires 'target_commitish'",
    );
    expect(
      declinedOf(TOOL.updateRelease, { release_id: 3, target_commitish: 'v1~2', body: 'x' }),
    ).toContain("'target_commitish' must be a branch name or a full commit SHA");
    await expectRefusedAsDeclined(TOOL.updateRelease, { release_id: 3, body: 'x' });
    await expectRefusedAsDeclined(TOOL.updateRelease, {
      release_id: 3,
      target_commitish: 'v1~2',
      body: 'x',
    });
  });
});

describe('a release file is base64 of 1 byte to the limit, with a bare media type', () => {
  const upload = (overrides: Record<string, unknown> = {}) => ({
    release_id: 3,
    target_commitish: 'main',
    name: 'app-linux.tar.gz',
    content_base64: Buffer.from('hello release').toString('base64'),
    ...overrides,
  });
  const contents: [string, string][] = [
    ['not base64', 'hello!'],
    ['unpadded', 'aGk'],
    ['empty', ''],
    ['over the limit', Buffer.alloc(MAX_ASSET_BYTES + 1).toString('base64')],
  ];

  test.each(contents)('content %s is declined by parts() and refused by execute', async (_l, c) => {
    expect(declinedOf(TOOL.uploadReleaseAsset, upload({ content_base64: c }))).toContain(
      "requires 'content_base64', the file in standard base64",
    );
    await expectRefusedAsDeclined(TOOL.uploadReleaseAsset, upload({ content_base64: c }));
  });

  test('a media type with parameters is declined, so no header is injected', async () => {
    for (const type of ['text/plain; charset=utf-8', 'text/plain\r\nX-Evil: 1']) {
      expect(declinedOf(TOOL.uploadReleaseAsset, upload({ content_type: type }))).toContain(
        "'content_type' must be a media type",
      );
      await expectRefusedAsDeclined(TOOL.uploadReleaseAsset, upload({ content_type: type }));
    }
    expect(partsOf(TOOL.uploadReleaseAsset, upload({ content_type: 'application/gzip' }))).toEqual({
      parts: [{ type: 'repository', resource: 'acme/app', action: ACTION.releaseAssetUpload }],
    });
  });
});

describe('a secret or variable value is 1 byte to 48 KiB, and never quoted back', () => {
  const VALUE = 'npm_SECRET-VALUE-MARKER-7f3a';
  test('an empty, oversized or non-string value is declined and refused without its content', async () => {
    const big = `${VALUE}${'x'.repeat(48 * 1024)}`;
    for (const value of ['', big, 42]) {
      const declined = declinedOf(TOOL.setSecret, { name: 'NPM_TOKEN', value });
      expect(declined).toContain("'value' must be a non-empty string of at most 49152 bytes");
      expect(declined).not.toContain(VALUE);
      await expectRefusedAsDeclined(TOOL.setSecret, { name: 'NPM_TOKEN', value });
    }
    expect(declinedOf(TOOL.setVariable, { name: 'REGION' })).toContain("'value' must be");
    await expectRefusedAsDeclined(TOOL.setVariable, { name: 'REGION' });
  });
});
