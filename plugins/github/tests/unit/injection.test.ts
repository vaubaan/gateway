/**
 * Identifier injection : every value of the arguments (or of the account)
 * that reaches a request path, a query string or a request body is fed the
 * same hostile values, to the split (`parts`) AND to `execute`.
 *
 * The rule under test : what is sent is exactly what was split. A value
 * is either refused by both — and then nothing is sent, not even the token
 * — or accepted by both, and then every request names the repository
 * and the resource the call names : the path GitHub receives is the path that
 * was built (no dot segment for a URL parser to remove) and it is one of the
 * paths the tool is expected to call.
 *
 * Octokit percent-encodes a path parameter with `encodeURIComponent`, which
 * leaves `.` and `..` as they are : `/contents/..` is sent as the repository
 * endpoint. The grammars the split and `execute` share are what makes that impossible.
 */
import { describe, expect, test } from 'vitest';

import { discoveredList } from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch, refusalText } from '@vaubaan/plugin-sdk/testing';

import { githubPlugin } from '../../src/index.ts';
import { accountCtx, branchesOf, executeCtx, repoCredential } from './fixtures.ts';

const API = 'https://api.github.com';
const R = '/repos/acme/app';
const base = { owner: 'acme', repo: 'app' };
const enc = encodeURIComponent;

const LONG = 'x'.repeat(5000);

/**
 * The branches the mission holds: the default one, and every branch name a position of
 * kind `branch` accepts, so a branch checked against the mission (its protection, a
 * release cut from it) is refused only by its grammar.
 */
const HELD = branchesOf(
  'main a/b %2e%2e %2f feature/x release-1.2 fix/issue-12_b user@topic été'.split(' '),
).concat(branchesOf(['dependabot/npm_and_yarn/lodash-4.17.21']));

/** The values every identifier position is fed. */
const HOSTILE: readonly string[] = [
  '..',
  '.',
  'a/../b',
  'a/b',
  '%2e%2e',
  '%2f',
  '..%2f',
  '',
  LONG,
  'a\nb',
  'a?x=1#y',
];

type Kind =
  | 'member'
  | 'optMember'
  | 'path'
  | 'revision'
  | 'optRevision'
  | 'branch'
  | 'optBranch'
  | 'segment'
  | 'label'
  | 'optSha'
  | 'optEvent'
  | 'number';

/** The hostile values that are legitimate at a position of each kind ; every other one must be refused. */
const ACCEPTED: Readonly<Record<Kind, readonly string[]>> = {
  // An owner, a repository : only the mission's own.
  member: [],
  optMember: [''],
  // A file path : several segments, any character GitHub stores, no dot segment.
  path: ['a/b', '%2e%2e', '%2f', '..%2f', 'a?x=1#y'],
  // A git name : `/` separates components, `%` is an ordinary character.
  revision: ['a/b', '%2e%2e', '%2f'],
  optRevision: ['a/b', '%2e%2e', '%2f', ''],
  branch: ['a/b', '%2e%2e', '%2f'],
  optBranch: ['a/b', '%2e%2e', '%2f', ''],
  // One path segment (a workflow file name) ; an empty value is "not given".
  segment: ['%2e%2e', '%2f', '..%2f', 'a?x=1#y', ''],
  // A label name : sent in the body, never in a path ; blank, overlong or multi-line refused.
  label: ['..', '.', 'a/../b', 'a/b', '%2e%2e', '%2f', '..%2f', 'a?x=1#y'],
  // A full commit SHA, an event name : a closed shape ; only "not given" passes.
  optSha: [''],
  optEvent: [''],
  number: [],
};

interface Sent {
  readonly method: string;
  /** The path as it was written in the request URL. */
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly json: unknown;
}

interface Position {
  readonly name: string;
  readonly kind: Kind;
  readonly tool: string;
  readonly args: (value: unknown) => Record<string, unknown>;
  /** Every path the tool may call for an accepted value. */
  readonly paths: (value: string) => readonly string[];
  /** Further checks on what was sent for an accepted value. */
  readonly sent?: (value: string, requests: readonly Sent[]) => void;
  /** The call may still fail after its first requests (a check against GitHub's answer). */
  readonly mayFailLater?: true;
}

const lastJson = (requests: readonly Sent[]): Record<string, unknown> =>
  requests.at(-1)!.json as Record<string, unknown>;

const PUSH_PATHS = (branch: string): readonly string[] => [
  `${R}/git/ref/${enc(`heads/${branch}`)}`,
  `${R}/git/commits/abc`,
  `${R}/git/blobs`,
  `${R}/git/trees`,
  `${R}/git/commits`,
  `${R}/git/refs/${enc(`heads/${branch}`)}`,
];

const POSITIONS: readonly Position[] = [
  {
    name: 'owner',
    kind: 'member',
    tool: 'github__list_branches',
    args: (v) => ({ owner: v, repo: 'app' }),
    paths: () => [],
  },
  {
    name: 'repo',
    kind: 'member',
    tool: 'github__list_branches',
    args: (v) => ({ owner: 'acme', repo: v }),
    paths: () => [],
  },
  {
    name: 'get_file_contents.path',
    kind: 'path',
    tool: 'github__get_file_contents',
    args: (v) => ({ ...base, path: v }),
    paths: (v) => [`${R}/contents/${enc(v)}`],
  },
  {
    name: 'get_file_contents.ref',
    kind: 'optRevision',
    tool: 'github__get_file_contents',
    args: (v) => ({ ...base, path: 'a.ts', ref: v }),
    paths: () => [`${R}/contents/a.ts`],
    sent: (v, requests) => expect(requests[0]!.query).toEqual({ ref: v === '' ? 'main' : v }),
  },
  {
    name: 'list_commits.sha',
    kind: 'optRevision',
    tool: 'github__list_commits',
    args: (v) => ({ ...base, sha: v }),
    paths: () => [`${R}/commits`],
    sent: (v, requests) => expect(requests[0]!.query).toEqual({ sha: v === '' ? 'main' : v }),
  },
  {
    name: 'get_commit.sha',
    kind: 'revision',
    tool: 'github__get_commit',
    args: (v) => ({ ...base, sha: v }),
    paths: (v) => [`${R}/commits/${enc(v)}`],
  },
  {
    name: 'list_workflow_runs.workflow_id',
    kind: 'segment',
    tool: 'github__list_workflow_runs',
    args: (v) => ({ ...base, workflow_id: v }),
    paths: (v) => [v === '' ? `${R}/actions/runs` : `${R}/actions/workflows/${enc(v)}/runs`],
  },
  {
    name: 'list_workflow_runs.branch',
    kind: 'optBranch',
    tool: 'github__list_workflow_runs',
    args: (v) => ({ ...base, branch: v }),
    paths: () => [`${R}/actions/runs`],
    sent: (v, requests) => expect(requests[0]!.query).toEqual(v === '' ? {} : { branch: v }),
  },
  {
    name: 'list_workflow_runs.head_sha',
    kind: 'optSha',
    tool: 'github__list_workflow_runs',
    args: (v) => ({ ...base, head_sha: v }),
    paths: () => [`${R}/actions/runs`],
  },
  {
    name: 'list_workflow_runs.event',
    kind: 'optEvent',
    tool: 'github__list_workflow_runs',
    args: (v) => ({ ...base, event: v }),
    paths: () => [`${R}/actions/runs`],
  },
  {
    name: 'list_commit_statuses.ref',
    kind: 'revision',
    tool: 'github__list_commit_statuses',
    args: (v) => ({ ...base, ref: v }),
    paths: (v) => [`${R}/commits/${enc(v)}/status`],
  },
  {
    name: 'get_branch_protection.branch',
    kind: 'branch',
    tool: 'github__get_branch_protection',
    args: (v) => ({ ...base, branch: v }),
    paths: (v) => [`${R}/branches/${enc(v)}/protection`],
  },
  {
    name: 'update_branch_protection.branch',
    kind: 'branch',
    tool: 'github__update_branch_protection',
    args: (v) => ({
      ...base,
      branch: v,
      required_status_checks: null,
      enforce_admins: true,
      required_pull_request_reviews: null,
      restrictions: null,
    }),
    paths: (v) => [`${R}/branches/${enc(v)}/protection`],
  },
  {
    name: 'create_branch.branch',
    kind: 'branch',
    tool: 'github__create_branch',
    args: (v) => ({ ...base, branch: v }),
    paths: () => [R, `${R}/git/ref/heads%2Fmain`, `${R}/git/refs`],
    sent: (v, requests) => expect(lastJson(requests).ref).toBe(`refs/heads/${v}`),
  },
  {
    name: 'create_branch.from_branch',
    kind: 'optBranch',
    tool: 'github__create_branch',
    args: (v) => ({ ...base, branch: 'feature/x', from_branch: v }),
    paths: (v) =>
      v === ''
        ? [R, `${R}/git/ref/heads%2Fmain`, `${R}/git/refs`]
        : [`${R}/git/ref/${enc(`heads/${v}`)}`, `${R}/git/refs`],
  },
  {
    name: 'create_or_update_file.path',
    kind: 'path',
    tool: 'github__create_or_update_file',
    args: (v) => ({ ...base, branch: 'feature/x', path: v, content: 'x', message: 'm' }),
    paths: (v) => [`${R}/contents/${enc(v)}`],
  },
  {
    name: 'create_or_update_file.branch',
    kind: 'branch',
    tool: 'github__create_or_update_file',
    args: (v) => ({ ...base, branch: v, path: 'a.ts', content: 'x', message: 'm' }),
    paths: () => [`${R}/contents/a.ts`],
    sent: (v, requests) => expect(lastJson(requests).branch).toBe(v),
  },
  {
    name: 'delete_file.path',
    kind: 'path',
    tool: 'github__delete_file',
    args: (v) => ({ ...base, branch: 'feature/x', path: v, message: 'm', sha: 'd' }),
    paths: (v) => [`${R}/contents/${enc(v)}`],
  },
  {
    name: 'delete_file.branch',
    kind: 'branch',
    tool: 'github__delete_file',
    args: (v) => ({ ...base, branch: v, path: 'a.ts', message: 'm', sha: 'd' }),
    paths: () => [`${R}/contents/a.ts`],
    sent: (v, requests) => expect(lastJson(requests).branch).toBe(v),
  },
  {
    name: 'push_files.branch',
    kind: 'branch',
    tool: 'github__push_files',
    args: (v) => ({ ...base, branch: v, message: 'm', files: [{ path: 'a.ts', content: '1' }] }),
    paths: (v) => PUSH_PATHS(v),
  },
  {
    name: 'push_files.files[].path',
    kind: 'path',
    tool: 'github__push_files',
    args: (v) => ({
      ...base,
      branch: 'feature/x',
      message: 'm',
      files: [{ path: v, content: '1' }],
    }),
    paths: () => PUSH_PATHS('feature/x'),
    sent: (v, requests) => {
      const tree = requests.find((r) => r.path === `${R}/git/trees`)!.json as {
        tree: readonly { path: string }[];
      };
      expect(tree.tree.map((t) => t.path)).toEqual([v]);
    },
  },
  {
    name: 'create_pull_request.head',
    kind: 'branch',
    tool: 'github__create_pull_request',
    args: (v) => ({ ...base, title: 't', head: v, base: 'main' }),
    paths: () => [`${R}/pulls`],
    sent: (v, requests) => expect(lastJson(requests).head).toBe(v),
  },
  {
    name: 'create_pull_request.base',
    kind: 'branch',
    tool: 'github__create_pull_request',
    args: (v) => ({ ...base, title: 't', head: 'feature/x', base: v }),
    paths: () => [`${R}/pulls`],
    sent: (v, requests) => expect(lastJson(requests).base).toBe(v),
  },
  {
    name: 'merge_pull_request.base',
    kind: 'optBranch',
    tool: 'github__merge_pull_request',
    args: (v) => ({ ...base, pull_number: 1, head: 'feature/x', base: v }),
    paths: () => [`${R}/pulls/1`, `${R}/pulls/1/merge`],
    // The mocked pull request targets `main` : any other declared base is refused after the read.
    mayFailLater: true,
  },
  {
    name: 'create_release.tag_name',
    kind: 'branch',
    tool: 'github__create_release',
    args: (v) => ({ ...base, tag_name: v }),
    paths: () => [tagLookup('main'), `${R}/releases`],
    sent: (v, requests) => expect(lastJson(requests).tag_name).toBe(v),
  },
  {
    name: 'create_release.target_commitish',
    // A branch only: a release reads the branch it is cut from (risk model §2.1).
    kind: 'optBranch',
    tool: 'github__create_release',
    args: (v) => ({ ...base, tag_name: 'v1.0.0', target_commitish: v }),
    paths: (v) => [tagLookup(v === '' ? 'main' : v), `${R}/releases`],
    sent: (v, requests) => expect(lastJson(requests).target_commitish).toBe(v === '' ? 'main' : v),
  },
  {
    name: 'add_labels.labels',
    kind: 'label',
    tool: 'github__add_labels',
    args: (v) => ({ ...base, issue_number: 1, labels: [v] }),
    paths: () => [`${R}/issues/1/labels`],
    sent: (v, requests) => expect(lastJson(requests).labels).toEqual([v]),
  },
  ...(
    [
      ['github__get_pull_request', 'pull_number', {}],
      ['github__merge_pull_request', 'pull_number', {}],
      ['github__get_issue', 'issue_number', {}],
      ['github__add_issue_comment', 'issue_number', { body: 'hi' }],
      ['github__add_labels', 'issue_number', { labels: ['e2e'] }],
      ['github__update_issue', 'issue_number', { title: 't' }],
      ['github__update_pull_request', 'pull_number', { title: 't' }],
      ['github__get_issue_comments', 'issue_number', {}],
      ['github__get_pull_request_reviews', 'pull_number', {}],
      ['github__get_pull_request_comments', 'pull_number', {}],
      ['github__get_pull_request_files', 'pull_number', {}],
      ['github__reply_to_pull_request_comment', 'pull_number', { comment_id: 2, body: 'b' }],
      ['github__reply_to_pull_request_comment', 'comment_id', { pull_number: 1, body: 'b' }],
      ['github__delete_release', 'release_id', {}],
      ['github__get_workflow_run', 'run_id', {}],
    ] as const
  ).map(([tool, key, extra]): Position => ({
    name: `${tool.slice('github__'.length)}.${key}`,
    kind: 'number',
    tool,
    args: (v) => ({ ...base, ...extra, [key]: v }),
    paths: () => [],
  })),
];

/** One answer that satisfies every call sequence of the dispatcher. */
const ANY_ANSWER = {
  default_branch: 'main',
  object: { sha: 'abc' },
  base: { ref: 'main' },
  tree: { sha: 'tree' },
  sha: 'sha',
};

function openFetch(): MockFetch {
  return mockFetch([
    // No tag shares a branch's name: create_release goes on (a tag of that name would stop it).
    { method: 'GET', url: (url) => url.includes('/git/ref/tags%2F'), status: 404, body: {} },
    { url: () => true, body: ANY_ANSWER },
  ]);
}

/** The path of the lookup create_release makes for a tag named like its branch. */
const tagLookup = (branch: string): string =>
  `${R}/git/ref/${encodeURIComponent(`tags/${branch}`)}`;

/** The requests sent to the REST API. */
function sentTo(fetch: MockFetch): Sent[] {
  const out: Sent[] = [];
  for (const call of fetch.calls) {
    const written = /^https:\/\/api\.github\.com(\/[^?#]*)/.exec(call.url);
    if (!written) throw new Error(`request outside the GitHub API : ${call.url}`);
    const parsed = new URL(call.url);
    // What a URL parser makes of the path is what GitHub receives.
    expect(parsed.origin).toBe(API);
    expect(parsed.pathname).toBe(written[1]);
    expect(parsed.hash).toBe('');
    out.push({
      method: call.method,
      path: written[1]!,
      query: Object.fromEntries(parsed.searchParams),
      json: call.json,
    });
  }
  return out;
}

async function run(
  tool: string,
  args: Record<string, unknown>,
): Promise<{ fetch: MockFetch; failed: boolean }> {
  const fetch = openFetch();
  try {
    // Declined by the executor (an `isError` result) or failed at the service (a throw).
    const result = await githubPlugin.execute(executeCtx(fetch, HELD), tool, args);
    return { fetch, failed: result.isError === true };
  } catch {
    return { fetch, failed: true };
  }
}

const label = (value: unknown): string =>
  typeof value === 'string' && value.length > 40
    ? `a ${value.length}-character value`
    : JSON.stringify(value);

describe('identifier positions — the split and execute agree on every hostile value', () => {
  test.each(POSITIONS.map((position) => [position.name, position] as const))(
    '%s',
    async (_name, position) => {
      for (const value of HOSTILE) {
        const at = label(value);
        const args = position.args(value);
        const outcome = githubPlugin.parts(position.tool, args, HELD);
        const accepted = 'parts' in outcome;
        expect(accepted, at).toBe(ACCEPTED[position.kind].includes(value));

        const { fetch, failed } = await run(position.tool, args);
        if (!accepted) {
          // Refused by the executor too, before any call.
          expect(failed, at).toBe(true);
          expect(fetch.calls, at).toHaveLength(0);
          continue;
        }
        if (position.mayFailLater !== true) expect(failed, at).toBe(false);
        const requests = sentTo(fetch);
        const allowed = position.paths(value);
        for (const request of requests) expect(allowed, at).toContain(request.path);
        if (!failed) position.sent?.(value, requests);
      }
    },
  );
});

describe('identifier positions — numbers', () => {
  test('a pull_number that is not a positive integer is declined by the split and refused by execute', async () => {
    for (const value of [
      1.5,
      -1,
      0,
      1e21,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '1',
      '1/../2',
      null,
    ]) {
      const args = { ...base, pull_number: value };
      for (const tool of ['github__get_pull_request', 'github__merge_pull_request']) {
        const at = `${tool} ${label(value)}`;
        expect(githubPlugin.parts(tool, args, HELD), at).toHaveProperty('declined');
        const { fetch, failed } = await run(tool, args);
        expect(failed, at).toBe(true);
        expect(fetch.calls, at).toHaveLength(0);
      }
    }
  });

  test('a positive integer names exactly that pull request, issue and release', async () => {
    const pull = await run('github__get_pull_request', { ...base, pull_number: 42 });
    expect(sentTo(pull.fetch).map((r) => r.path)).toEqual([`${R}/pulls/42`]);
    const issue = await run('github__get_issue', { ...base, issue_number: 7 });
    expect(sentTo(issue.fetch).map((r) => r.path)).toEqual([`${R}/issues/7`]);
    const release = await run('github__delete_release', { ...base, release_id: 9 });
    expect(sentTo(release.fetch).map((r) => r.path)).toEqual([`${R}/releases/9`]);
  });

  test('a run_id or job_id that is not a positive integer is declined by the split and refused by execute', async () => {
    for (const value of [1.5, -1, 0, 1e21, Number.NaN, '1', '1/../2', '..', null]) {
      for (const [tool, key] of [
        ['github__list_workflow_jobs', 'run_id'],
        ['github__get_job_logs', 'job_id'],
        ['github__get_workflow_run', 'run_id'],
      ] as const) {
        const at = `${key} ${label(value)}`;
        const args = { ...base, [key]: value };
        expect(githubPlugin.parts(tool, args, HELD), at).toHaveProperty('declined');
        const { fetch, failed } = await run(tool, args);
        expect(failed, at).toBe(true);
        expect(fetch.calls, at).toHaveLength(0);
      }
    }
  });

  test('a positive integer names exactly that run and that job', async () => {
    const jobs = await run('github__list_workflow_jobs', { ...base, run_id: 42 });
    expect(sentTo(jobs.fetch).map((r) => r.path)).toEqual([`${R}/actions/runs/42/jobs`]);
    const logs = await run('github__get_job_logs', { ...base, job_id: 7 });
    expect(sentTo(logs.fetch).map((r) => r.path)).toEqual([`${R}/actions/jobs/7/logs`]);
    const one = await run('github__get_workflow_run', { ...base, run_id: 42 });
    expect(sentTo(one.fetch).map((r) => r.path)).toEqual([`${R}/actions/runs/42`]);
  });
});

describe('identifier positions — what a legitimate value still reaches', () => {
  test('a dotted repository, the `.github` repository, an enterprise-managed owner are repositories like another', async () => {
    for (const ref of ['acme/my.repo', 'acme/.github', 'acme_corp/app-2']) {
      const account = { fields: { repository: ref } };
      const slash = ref.indexOf('/');
      const args = { owner: ref.slice(0, slash), repo: ref.slice(slash + 1) };
      expect(githubPlugin.parts('github__list_branches', args, [], account), ref).toHaveProperty(
        'parts',
      );
      const fetch = openFetch();
      const credential = {
        ...repoCredential,
        fields: { ...repoCredential.fields, repository: ref },
      };
      await githubPlugin.execute(
        executeCtx(fetch, [], { credential }),
        'github__list_branches',
        args,
      );
      expect(
        sentTo(fetch).map((r) => r.path),
        ref,
      ).toEqual([`/repos/${ref}/branches`]);
    }
  });

  test('a legitimate branch is accepted and sent as it is', async () => {
    for (const branch of [
      'main',
      'feature/x',
      'release-1.2',
      'fix/issue-12_b',
      'dependabot/npm_and_yarn/lodash-4.17.21',
      'user@topic',
      'été',
    ]) {
      const args = { ...base, branch };
      expect(
        githubPlugin.parts('github__get_branch_protection', args, HELD),
        branch,
      ).toHaveProperty('parts');
      const { fetch } = await run('github__get_branch_protection', args);
      expect(
        sentTo(fetch).map((r) => r.path),
        branch,
      ).toEqual([`${R}/branches/${enc(branch)}/protection`]);
    }
  });

  test('a legitimate path is accepted and sent as it is', async () => {
    for (const path of [
      '.github/workflows/ci.yml',
      'src/a b.ts',
      'docs/100%.md',
      'a/..b/c...d',
      '.env',
      'src/[id]/page.tsx',
    ]) {
      const args = { ...base, path };
      expect(githubPlugin.parts('github__get_file_contents', args, HELD), path).toHaveProperty(
        'parts',
      );
      const { fetch } = await run('github__get_file_contents', args);
      expect(
        sentTo(fetch).map((r) => r.path),
        path,
      ).toEqual([`${R}/contents/${enc(path)}`]);
    }
  });

  test('a legitimate revision is accepted and sent as it is', async () => {
    for (const sha of ['HEAD~2', 'main^', 'v1.2.3', 'refs/tags/v1.2.3', '9f30f15']) {
      const args = { ...base, sha };
      expect(githubPlugin.parts('github__get_commit', args, HELD), sha).toHaveProperty('parts');
      const { fetch } = await run('github__get_commit', args);
      expect(
        sentTo(fetch).map((r) => r.path),
        sha,
      ).toEqual([`${R}/commits/${enc(sha)}`]);
    }
  });

  test('a legitimate workflow id is accepted and sent as it is', async () => {
    for (const workflowId of ['ci.yml', 'build and test.yaml', 12345]) {
      const at = label(workflowId);
      const args = { ...base, workflow_id: workflowId };
      expect(githubPlugin.parts('github__list_workflow_runs', args, HELD), at).toHaveProperty(
        'parts',
      );
      const { fetch } = await run('github__list_workflow_runs', args);
      expect(
        sentTo(fetch).map((r) => r.path),
        at,
      ).toEqual([`${R}/actions/workflows/${enc(String(workflowId))}/runs`]);
    }
  });

  test('a pull request from a fork, its head `owner:branch`, is declined by the split, naming why', () => {
    // SDK 6: a part names a branch of the repository, and no branch of it holds ':' (sdk6.test.ts).
    // The host reaches execute only once the split accepts, so the head is never sent.
    const args = { ...base, title: 't', head: 'contributor:feature/x', base: 'main' };
    expect(githubPlugin.parts('github__create_pull_request', args, HELD)).toEqual({
      declined:
        "the head 'contributor:feature/x' names a branch of a fork (owner:branch), by no single name of a branch of acme/app: open the pull request from a branch of the repository",
    });
  });
});

describe('identifier positions — more refusals, by the split and by execute alike', () => {
  const refusedByBoth = async (
    tool: string,
    args: Record<string, unknown>,
    at?: string,
  ): Promise<void> => {
    expect(githubPlugin.parts(tool, args, HELD), at).toHaveProperty('declined');
    const { fetch, failed } = await run(tool, args);
    expect(failed, at).toBe(true);
    expect(fetch.calls, at).toHaveLength(0);
  };

  test('a value that is not a branch name is refused', async () => {
    for (const branch of [
      'main.lock',
      '.hidden',
      'a//b',
      '/main',
      'main/',
      'a b',
      'a\tb',
      'a\\b',
      'a..b',
      'a~1',
      'a^',
      'a:b',
      'a*',
      'a[0]',
      'a@{1}',
      '@',
      '-rf',
      'main.',
      'a\u200bb',
      'a\u0000b',
      'refs/heads/main',
      'heads/main',
    ]) {
      const at = label(branch);
      await refusedByBoth('github__update_branch_protection', { ...base, branch }, at);
      await refusedByBoth('github__create_branch', { ...base, branch }, at);
      await refusedByBoth(
        'github__create_branch',
        { ...base, branch: 'feature/x', from_branch: branch },
        at,
      );
    }
  });

  test('a value that is not a file path is refused', async () => {
    for (const path of [
      '/a.ts',
      'a//b',
      'a/',
      './a',
      'a/./b',
      'a\\b',
      'a\u0000b',
      'a\rb',
      'a\u2028b',
    ]) {
      const at = label(path);
      await refusedByBoth('github__get_file_contents', { ...base, path }, at);
      await refusedByBoth(
        'github__delete_file',
        { ...base, branch: 'feature/x', path, message: 'm', sha: 'd' },
        at,
      );
    }
  });

  test('a workflow id that is neither a file name nor a positive integer is refused', async () => {
    for (const workflowId of [{ id: 1 }, true, ['ci.yml'], 1.5, -3, 0]) {
      await refusedByBoth(
        'github__list_workflow_runs',
        { ...base, workflow_id: workflowId },
        label(workflowId),
      );
    }
  });

  test('an optional name that is not a string is refused, not read as absent', async () => {
    for (const value of [5, { ref: 'main' }, ['main']]) {
      const at = label(value);
      await refusedByBoth('github__get_file_contents', { ...base, path: 'a.ts', ref: value }, at);
      await refusedByBoth('github__list_commits', { ...base, sha: value }, at);
      await refusedByBoth(
        'github__merge_pull_request',
        { ...base, pull_number: 1, base: value },
        at,
      );
    }
  });

  test('mint_install_token refuses a repository outside the mission', async () => {
    for (const repoFullName of [
      'acme/app/x',
      'acme',
      'other/app',
      'acme/app ',
      'ACME/app',
      'acme/../acme/app',
    ]) {
      await refusedByBoth(
        'github__mint_install_token',
        { purpose: 'clone', repoFullName },
        label(repoFullName),
      );
    }
  });

  test('an owner and a repository that only join to a mission ref are refused', async () => {
    const odd = [{ service: 'github', ref: 'acme/team/app', displayName: 'odd' }];
    for (const args of [
      { owner: 'acme/team', repo: 'app' },
      { owner: 'acme', repo: 'team/app' },
    ]) {
      expect(githubPlugin.parts('github__list_branches', args, odd)).toHaveProperty('declined');
      const fetch = openFetch();
      await refusalText(
        githubPlugin.execute(executeCtx(fetch, odd), 'github__list_branches', args),
      );
      expect(fetch.calls).toHaveLength(0);
    }
  });

  test('a call without a repository never gets an installation-wide token', async () => {
    for (const args of [{}, { owner: 'acme' }, { owner: 'acme', repo: '' }, { repo: 'app' }]) {
      const { fetch, failed } = await run('github__list_branches', args);
      expect(failed).toBe(true);
      expect(fetch.calls).toHaveLength(0);
    }
  });

  test("create_branch copies the default branch discovery listed, a name it holds to the grammar, never GitHub's answer of the moment", async () => {
    const fetch = mockFetch([{ url: () => true, body: ANY_ANSWER }]);
    await githubPlugin.execute(executeCtx(fetch, branchesOf(['main'])), 'github__create_branch', {
      ...base,
      branch: 'feature/x',
    });
    // No read of the repository for its default branch: the base is the one the parts read.
    expect(sentTo(fetch).map((r) => r.path)).toEqual([
      `${R}/git/ref/heads%2Fmain`,
      `${R}/git/refs`,
    ]);
  });
});

describe('identifier positions — the account', () => {
  test('discovery lists only branches a call can name', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}${R}`, body: { full_name: 'acme/app', default_branch: 'main' } },
      {
        method: 'GET',
        url: (url) => url.startsWith(`${API}${R}/branches?`),
        body: [
          { name: 'main' },
          { name: 'feature/.x' },
          { name: 'a..b' },
          { name: 'refs/heads/x' },
          { name: 'feature/x' },
        ],
      },
    ]);
    const warnings: string[] = [];
    const logger = {
      debug: () => undefined,
      info: () => undefined,
      warn: (message: string) => void warnings.push(message),
      error: () => undefined,
    };
    const resources = await githubPlugin.discoverResources(
      accountCtx(fetch, { credential: repoCredential, logger }),
    );
    expect(discoveredList(resources).resources.map((r) => r.ref)).toEqual([
      'acme/app',
      'acme/app:main',
      'acme/app:feature/x',
    ]);
    expect(warnings).toHaveLength(3);
  });
});
