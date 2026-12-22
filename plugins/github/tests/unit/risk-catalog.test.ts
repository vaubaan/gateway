/**
 * Tool → risk binding of the github plugin : each row runs `classifyGithub`
 * and matches the emitted slices against the shipped catalog, then pins the
 * exact set of risks the call touches. `classify.test.ts` stops at the slice
 * strings ; this file is what fails when a catalog pattern or a classifier
 * branch moves a call to another risk.
 *
 * Every declared tool has at least one row (asserted at the end). Risk ids
 * are written without their `github.` prefix.
 */
import { describe, expect, test } from 'vitest';

import { prepareCatalog, risksTouchedByAll } from '@vaubaan/plugin-sdk/testing';

import type { Resource } from '@vaubaan/plugin-sdk';

import { classifyGithub } from '../../src/classify.ts';
import { githubCatalog, githubPlugin, workingBranchesOf } from '../../src/index.ts';
import { EXAMPLE_BRANCHES } from '../../src/examples.ts';

const repo = { owner: 'acme', repo: 'app' };
const WORKFLOW = '.github/workflows/ci.yml';
const FALLBACK = 'uncategorized-write';

const file = (branch: string, path = 'src/a.ts') => ({
  ...repo,
  branch,
  path,
  content: 'x',
  message: 'm',
});
const push = (branch: string, ...paths: string[]) => ({
  ...repo,
  branch,
  message: 'm',
  files: paths.map((path) => ({ path, content: 'x' })),
});

type Row = readonly [
  tool: string,
  label: string,
  args: Readonly<Record<string, unknown>>,
  risks: readonly string[],
];

const READS: readonly Row[] = [
  ['list_branches', 'all branches', repo, ['read-repository']],
  ['list_commits', 'default branch', repo, ['read-code']],
  ['list_commits', 'of a branch', { ...repo, sha: 'feature/x' }, ['read-code']],
  ['get_file_contents', 'default branch', { ...repo, path: 'README.md' }, ['read-code']],
  ['get_file_contents', 'on main', { ...repo, path: 'src/a.ts', ref: 'main' }, ['read-code']],
  ['get_file_contents', 'a workflow file', { ...repo, path: WORKFLOW }, ['read-code']],
  ['get_commit', 'one commit', { ...repo, sha: 'deadbeef' }, ['read-repository']],
  ['list_tags', 'all tags', repo, ['read-repository']],
  ['list_pull_requests', 'open', { ...repo, state: 'open' }, ['read-meta']],
  ['get_pull_request', 'one', { ...repo, pull_number: 1 }, ['read-meta']],
  ['list_issues', 'all', repo, ['read-meta']],
  ['get_issue', 'one', { ...repo, issue_number: 1 }, ['read-meta']],
  // The conversation, the reviews, the code comments and the diff of a pull request.
  ['get_issue_comments', 'of a pull request', { ...repo, issue_number: 1 }, ['read-meta']],
  ['get_pull_request_reviews', 'one', { ...repo, pull_number: 1 }, ['read-meta']],
  ['get_pull_request_comments', 'one', { ...repo, pull_number: 1 }, ['read-meta']],
  ['get_pull_request_files', 'one', { ...repo, pull_number: 1 }, ['read-meta']],
  ['list_releases', 'all', repo, ['read-meta']],
  ['get_release_by_tag', 'one', { ...repo, tag: 'v1.0.0' }, ['read-meta']],
  ['get_latest_release', 'the latest', repo, ['read-meta']],
  ['list_workflows', 'all', repo, ['read-meta']],
  ['list_workflow_runs', 'of the repository', repo, ['read-meta']],
  ['list_workflow_runs', 'of a workflow', { ...repo, workflow_id: 'ci.yml' }, ['read-meta']],
  [
    'list_workflow_runs',
    'of a commit, by event',
    { ...repo, head_sha: 'a'.repeat(40), event: 'push' },
    ['read-meta'],
  ],
  ['get_workflow_run', 'one run', { ...repo, run_id: 7 }, ['read-meta']],
  ['list_workflow_jobs', 'of a run', { ...repo, run_id: 7 }, ['read-meta']],
  ['get_job_logs', 'of a job', { ...repo, job_id: 9, tail: true }, ['read-meta']],
  // What a run produced, read on the run's branch like its files : `read-code`.
  ['list_run_artifacts', 'of a run on main', { ...repo, run_id: 7, branch: 'main' }, ['read-code']],
  [
    'read_artifact',
    'a file of an artifact of feature/*',
    { ...repo, artifact_id: 11, branch: 'feature/x', path: 'report.txt' },
    ['read-code'],
  ],
  // Statuses : metadata beside the runs, never `read-code` (no slice under `commit[…]`).
  ['list_commit_statuses', 'of a commit', { ...repo, ref: 'a'.repeat(40) }, ['read-meta']],
  // Deployments and environments : repository-wide metadata, a `ref` filter included.
  ['list_deployments', 'all', { ...repo }, ['read-meta']],
  [
    'list_deployments',
    'filtered by environment and ref',
    { ...repo, environment: 'production', ref: 'feature/x' },
    ['read-meta'],
  ],
  ['list_deployment_statuses', 'of one', { ...repo, deployment_id: 5 }, ['read-meta']],
  ['list_environments', 'all', { ...repo }, ['read-meta']],
  ['list_pending_deployments', 'of a run', { ...repo, run_id: 7 }, ['read-meta']],
  // Secrets by name, variables with their values : repository-wide metadata.
  ['list_secrets', 'names only', { ...repo }, ['read-meta']],
  ['list_variables', 'all', { ...repo }, ['read-meta']],
  ['get_variable', 'one', { ...repo, name: 'DEPLOY_REGION' }, ['read-meta']],
  ['list_commit_statuses', 'of a branch head', { ...repo, ref: 'main' }, ['read-meta']],
  [
    'list_commit_statuses',
    'of a ref the slice grammar cannot carry',
    { ...repo, ref: 'feature/ü' },
    ['read-meta'],
  ],
  // On the branch it protects : a branch read (SDK 5.0).
  ['get_branch_protection', 'of main', { ...repo, branch: 'main' }, ['read-code']],
  ['search_code', 'account-wide', { q: 'foo' }, ['search-global']],
  ['search_issues', 'account-wide', { q: 'foo' }, ['search-global']],
];

const BRANCH_AND_FILE_WRITES: readonly Row[] = [
  ['create_branch', 'feature/*', { ...repo, branch: 'feature/x' }, ['feature-branch-write']],
  ['create_branch', 'fix/*', { ...repo, branch: 'fix/x' }, ['feature-branch-write']],
  // `feat/<id>-<slug>` : Conventional Commits, this repository's own convention.
  ['create_branch', 'feat/*', { ...repo, branch: 'feat/x' }, ['feature-branch-write']],
  ['create_branch', 'release-*', { ...repo, branch: 'release-2026' }, ['merge-protected']],
  ['create_branch', 'unconventional name', { ...repo, branch: 'wip-x' }, [FALLBACK]],
  // A name the slice grammar cannot carry is "any" (`branch[*]`), whatever its
  // prefix : it touches what any branch may, the working AND the protected
  // branches' risk. Repaired (`feature/-`, `release--`), it touched one of them.
  ...['feature/ü', 'feature/a+b', 'release-ü'].map((branch): Row => [
    'create_branch',
    `${branch}, outside the slice grammar`,
    { ...repo, branch },
    ['feature-branch-write', 'merge-protected'],
  ]),

  ['create_or_update_file', 'feature/*', file('feature/x'), ['feature-branch-write']],
  ['create_or_update_file', 'feat/*', file('feat/x'), ['feature-branch-write']],
  ['create_or_update_file', 'main', file('main'), ['merge-protected']],
  ['create_or_update_file', 'master', file('master'), ['merge-protected']],
  ['create_or_update_file', 'production', file('production'), ['merge-protected']],
  [
    'create_or_update_file',
    'workflow on feature/*',
    file('feature/x', WORKFLOW),
    ['feature-branch-write', 'workflow-write-via-file'],
  ],
  [
    'create_or_update_file',
    'workflow (.yaml) on main',
    file('main', '.github/workflows/release.yaml'),
    ['merge-protected', 'workflow-write-via-file'],
  ],
  [
    'create_or_update_file',
    'not a workflow : nested below workflows/',
    file('feature/x', '.github/workflows/lib/a.yml'),
    ['feature-branch-write'],
  ],
  ['create_or_update_file', 'unconventional branch', file('wip-x'), [FALLBACK]],
  // A path the slice grammar cannot carry is "any" (`file[*]`) : the branch decides.
  [
    'create_or_update_file',
    'a path with a space on feature/*',
    file('feature/x', 'docs/my notes.md'),
    ['feature-branch-write'],
  ],
  [
    'create_or_update_file',
    'workflow on an unconventional branch',
    file('wip-x', WORKFLOW),
    ['workflow-write-via-file', FALLBACK],
  ],

  ['delete_file', 'feature/*', { ...file('feature/x'), sha: 'd' }, ['feature-branch-write']],
  ['delete_file', 'main', { ...file('main'), sha: 'd' }, ['merge-protected']],
  [
    'delete_file',
    'workflow on feature/*',
    { ...file('feature/x', WORKFLOW), sha: 'd' },
    ['feature-branch-write', 'workflow-write-via-file'],
  ],

  ['push_files', 'one file on feature/*', push('feature/x', 'a.ts'), ['feature-branch-write']],
  [
    'push_files',
    'two files on feat/*',
    push('feat/x', 'a.ts', 'b.ts'),
    ['feature-branch-write', 'bulk-file-write'],
  ],
  [
    'push_files',
    'two files on feature/*',
    push('feature/x', 'a.ts', 'b.ts'),
    ['feature-branch-write', 'bulk-file-write'],
  ],
  [
    'push_files',
    'two files on main',
    push('main', 'a.ts', 'b.ts'),
    ['merge-protected', 'bulk-file-write'],
  ],
  [
    'push_files',
    'a workflow among the files',
    push('feature/x', 'a.ts', WORKFLOW),
    ['feature-branch-write', 'workflow-write-via-file', 'bulk-file-write'],
  ],
  [
    'push_files',
    'two files on an unconventional branch',
    push('wip-x', 'a.ts', 'b.ts'),
    ['bulk-file-write', FALLBACK],
  ],
];

const OTHER_WRITES: readonly Row[] = [
  [
    'create_pull_request',
    'feature/* into main',
    { ...repo, title: 't', head: 'feature/x', base: 'main' },
    ['pr-write', 'create-pr'],
  ],
  // Editing a pull request, its draft state included, is the risk of opening one ; a new base
  // also proposes into it, on the branch.
  [
    'update_pull_request',
    'ready for review',
    { ...repo, pull_number: 1, draft: false },
    ['pr-write'],
  ],
  [
    'update_pull_request',
    'title and body',
    { ...repo, pull_number: 1, title: 't', body: 'b' },
    ['pr-write'],
  ],
  [
    'update_pull_request',
    'a new base, main',
    { ...repo, pull_number: 1, base: 'main' },
    ['pr-write', 'create-pr'],
  ],
  // A merge names its base branch alone : no pull-request risk (P714).
  [
    'merge_pull_request',
    'no declared base (main)',
    { ...repo, pull_number: 1, head: 'feature/x' },
    ['merge-protected'],
  ],
  [
    'merge_pull_request',
    'into main',
    { ...repo, pull_number: 1, head: 'feature/x', base: 'main' },
    ['merge-protected'],
  ],
  [
    'merge_pull_request',
    'into release-*',
    { ...repo, pull_number: 1, head: 'feature/x', base: 'release-1' },
    ['merge-protected'],
  ],
  [
    'merge_pull_request',
    'into feature/*',
    { ...repo, pull_number: 1, head: 'feature/x', base: 'feature/x' },
    ['feature-branch-write'],
  ],
  // No named risk covers a merge into a branch outside both conventions : fallback.
  [
    'merge_pull_request',
    'into wip-x',
    { ...repo, pull_number: 1, head: 'feature/x', base: 'wip-x' },
    [FALLBACK],
  ],
  ['add_issue_comment', 'on an issue', { ...repo, issue_number: 1, body: 'b' }, ['comment-write']],
  // A reply in a code-comment thread is a comment : not a pull-request write.
  [
    'reply_to_pull_request_comment',
    'in a thread',
    { ...repo, pull_number: 1, comment_id: 42, body: 'Done.' },
    ['comment-write'],
  ],
  ['add_labels', 'one label', { ...repo, issue_number: 1, labels: ['e2e'] }, ['label-write']],
  // A label is not a comment : neither risk covers the other's slice.
  [
    'add_labels',
    'a name the slice grammar cannot carry',
    { ...repo, issue_number: 1, labels: ['good first issue', 'e2e'] },
    ['label-write'],
  ],
  // Editing an issue is neither a comment nor a label beneath it.
  [
    'update_issue',
    'title and body',
    { ...repo, issue_number: 1, title: 't', body: 'b' },
    ['issue-write'],
  ],
  // Publishing and deleting are two risks with two patterns : neither requires the other.
  ['create_release', 'release and tag', { ...repo, tag_name: 'v1.0.0' }, ['create-release']],
  ['delete_release', 'one', { ...repo, release_id: 1 }, ['delete-release']],
  ['update_branch_protection', 'of main', { ...repo, branch: 'main' }, ['branch-protection-write']],
];

/**
 * The CI acts (risk model §7.2bis) : each its own risk, whatever the branch — never a
 * branch write, a merge or the fallback.
 */
const CI_ACTS: readonly Row[] = [
  ['run_workflow', 'on the default branch', { ...repo, workflow_id: 'ci.yml' }, ['workflow-start']],
  [
    'run_workflow',
    'on feature/*, with inputs',
    { ...repo, workflow_id: 7, ref: 'feature/x', inputs: { dry_run: true } },
    ['workflow-start'],
  ],
  ['rerun_workflow_run', 'on main', { ...repo, run_id: 7, branch: 'main' }, ['workflow-rerun']],
  [
    'rerun_failed_jobs',
    'on an unconventional branch',
    { ...repo, run_id: 7, branch: 'wip-x' },
    ['workflow-rerun'],
  ],
  [
    'cancel_workflow_run',
    'on feature/*',
    { ...repo, run_id: 7, branch: 'feature/x' },
    ['workflow-cancel'],
  ],
  // Deleting what a run produced : its own risk, on any branch, never a branch write.
  ['delete_artifact', 'on main', { ...repo, artifact_id: 11, branch: 'main' }, ['artifact-delete']],
  [
    'delete_artifact',
    'on feature/*',
    { ...repo, artifact_id: 11, branch: 'feature/x' },
    ['artifact-delete'],
  ],
  // Reviewing a run waiting on an environment : its own risk, never a branch write.
  [
    'review_pending_deployments',
    'approve production on main',
    {
      ...repo,
      run_id: 7,
      branch: 'main',
      environment: 'production',
      state: 'approved',
      comment: 'ok',
    },
    ['deployment-review'],
  ],
  [
    'review_pending_deployments',
    'reject an environment whose name the slice grammar cannot carry',
    {
      ...repo,
      run_id: 7,
      branch: 'feature/x',
      environment: 'Prod EU',
      state: 'rejected',
      comment: 'no',
    },
    ['deployment-review'],
  ],
];

/**
 * The repository's secrets and variables written (risk model §7.2bis) : each act its own
 * risk, never the fallback, never another act's ; a lower-case name is GitHub's capitals.
 */
const SECRETS_AND_VARIABLES: readonly Row[] = [
  ['set_secret', 'one', { ...repo, name: 'NPM_TOKEN', value: 'v' }, ['secret-write']],
  ['set_secret', 'lower-case name', { ...repo, name: 'npm_token', value: 'v' }, ['secret-write']],
  ['delete_secret', 'one', { ...repo, name: 'NPM_TOKEN' }, ['secret-delete']],
  ['set_variable', 'one', { ...repo, name: 'REGION', value: 'eu' }, ['variable-write']],
  ['delete_variable', 'one', { ...repo, name: 'REGION' }, ['variable-delete']],
];

/**
 * One existing release (risk model §7.4) : editing, publishing, uploading a file and deleting
 * one are each their own risk ; never `delete-release`, never `create-release`, never the
 * fallback. Publishing and editing in one call touch both.
 */
const at = { ...repo, release_id: 3, target_commitish: 'main' };
const RELEASES: readonly Row[] = [
  ['update_release', 'notes', { ...at, body: 'Fixed.' }, ['release-edit']],
  ['update_release', 'marked prerelease', { ...at, prerelease: true }, ['release-edit']],
  ['update_release', 'a draft published', { ...at, draft: false }, ['release-publish']],
  ['update_release', 'no longer a prerelease', { ...at, prerelease: false }, ['release-publish']],
  [
    'update_release',
    'notes and published',
    { ...at, name: 'v1', draft: false },
    ['release-edit', 'release-publish'],
  ],
  [
    'upload_release_asset',
    'one file',
    { ...at, name: 'app.zip', content_base64: 'aGk=' },
    ['release-asset-upload'],
  ],
  [
    'upload_release_asset',
    'a name the slice cannot carry',
    { ...at, name: 'my app (x64).zip', content_base64: 'aGk=' },
    ['release-asset-upload'],
  ],
  ['delete_release_asset', 'one file', { ...at, asset_id: 9 }, ['release-asset-delete']],
];

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
type Kind = 'create' | 'fast-forward' | 'force' | 'delete';
const gitUpdate = (ref: string, kind: Kind, files: readonly string[] = ['src/a.ts']) => ({
  ref,
  old: kind === 'create' ? null : OLD,
  new: kind === 'delete' ? null : NEW,
  kind,
  commits: kind === 'delete' ? 0 : 1,
  files: kind === 'delete' ? [] : files,
  workflow_files: files.filter((f) => f.startsWith('.github/workflows/')),
  reads: [] as string[],
});
const gitPush = (...updates: ReturnType<typeof gitUpdate>[]) => ({
  repository: 'acme/app',
  updates,
});

/** The git remote's two tools (spec §4.1 ter) : never MCP tools, classified the same way. */
const GIT: readonly Row[] = [
  ['git_fetch', 'refs', { repository: 'acme/app', step: 'refs' }, ['read-repository']],
  ['git_fetch', 'pack', { repository: 'acme/app', step: 'pack' }, ['read-repository']],
  [
    'git_push',
    'new feature branch',
    gitPush(gitUpdate('refs/heads/feature/x', 'create')),
    ['git-push', 'feature-branch-write'],
  ],
  [
    'git_push',
    'fast-forward on a feature branch',
    gitPush(gitUpdate('refs/heads/fix/y', 'fast-forward')),
    ['git-push', 'feature-branch-write'],
  ],
  [
    'git_push',
    'new feat/* branch (refused on the fallback before catalog v7)',
    gitPush(gitUpdate('refs/heads/feat/v5-plugin-context7', 'create')),
    ['git-push', 'feature-branch-write'],
  ],
  [
    'git_push',
    'force on a feature branch',
    gitPush(gitUpdate('refs/heads/feature/x', 'force')),
    ['git-push', 'feature-branch-write', 'force-push'],
  ],
  [
    'git_push',
    'to main',
    gitPush(gitUpdate('refs/heads/main', 'fast-forward')),
    ['git-push', 'merge-protected'],
  ],
  [
    'git_push',
    'unconventional branch',
    gitPush(gitUpdate('refs/heads/wip', 'create')),
    ['git-push', FALLBACK],
  ],
  [
    'git_push',
    'workflow change',
    gitPush(gitUpdate('refs/heads/feature/ci', 'fast-forward', [WORKFLOW])),
    ['git-push', 'feature-branch-write', 'workflow-write-via-file'],
  ],
  [
    'git_push',
    'delete a feature branch',
    gitPush(gitUpdate('refs/heads/feature/old', 'delete')),
    ['git-push', 'feature-branch-write', 'branch-delete'],
  ],
  [
    'git_push',
    'delete main',
    gitPush(gitUpdate('refs/heads/main', 'delete')),
    ['git-push', 'merge-protected', 'branch-delete'],
  ],
  [
    'git_push',
    'new tag',
    gitPush(gitUpdate('refs/tags/v1.2.0', 'create')),
    ['git-push-tag', 'tag-write', 'create-release'],
  ],
  [
    'git_push',
    'moved tag',
    gitPush(gitUpdate('refs/tags/v1.2.0', 'force')),
    ['git-push-tag', 'tag-write', 'create-release', 'force-push-tag'],
  ],
  [
    'git_push',
    'tag with a workflow change',
    gitPush(gitUpdate('refs/tags/v2', 'create', [WORKFLOW])),
    // A tag push is decided at root : no workflow marker on a tag (SDK 5.0).
    ['git-push-tag', 'tag-write', 'create-release'],
  ],
  [
    'git_push',
    'deleted tag',
    gitPush(gitUpdate('refs/tags/v1.2.0', 'delete')),
    ['git-push-tag', 'tag-write', 'create-release'],
  ],
  [
    'git_push',
    'two refs at once',
    gitPush(gitUpdate('refs/heads/feature/x', 'create'), gitUpdate('refs/heads/main', 'force')),
    ['git-push', 'feature-branch-write', 'merge-protected', 'force-push'],
  ],
];

const ROWS: readonly Row[] = [
  ...READS,
  ...BRANCH_AND_FILE_WRITES,
  ...OTHER_WRITES,
  ...CI_ACTS,
  ...SECRETS_AND_VARIABLES,
  ...RELEASES,
  ...GIT,
];

const resources: readonly Resource[] = EXAMPLE_BRANCHES;
const indexed = prepareCatalog(githubCatalog.catalog, { warn: () => undefined });
const ID_PREFIX = 'github.';

function risksOf(tool: string, args: Readonly<Record<string, unknown>>): string[] {
  const out = classifyGithub(`github__${tool}`, args, resources);
  if ('denied' in out) throw new Error(`expected slices, got denied: ${out.denied}`);
  return risksTouchedByAll(out.slices, indexed).map((id) => {
    if (!id.startsWith(ID_PREFIX)) throw new Error(`risk '${id}' is not a github risk`);
    return id.slice(ID_PREFIX.length);
  });
}

describe('github — the risks each tool touches', () => {
  test.each(ROWS)('%s (%s)', (tool, _label, args, risks) => {
    expect(risksOf(tool, args).sort()).toEqual([...risks].sort());
  });

  test('every declared tool has a row, the two tools of the git remote included', () => {
    const covered = new Set(ROWS.map(([tool]) => `github__${tool}`));
    const declared = [
      ...githubPlugin.tools.map((t) => t.name),
      githubPlugin.gitRemote.fetchTool,
      githubPlugin.gitRemote.pushTool,
    ];
    expect(declared.filter((name) => !covered.has(name))).toEqual([]);
  });

  test('the rows name every risk of the catalog, and only risks of the catalog', () => {
    const expected = new Set(ROWS.flatMap(([, , , risks]) => risks));
    // A deprecated risk is matched by no call : the rows leave it out.
    const catalogIds = githubCatalog.catalog.risks
      .filter((r) => !r.deprecated)
      .map((r) => r.id.slice(ID_PREFIX.length));
    expect(catalogIds.filter((id) => !expected.has(id))).toEqual([]);
    expect([...expected].filter((id) => !catalogIds.includes(id))).toEqual([]);
  });

  test('no read touches a write risk, and no row is left without a risk', () => {
    const readRisks = new Set(['read-code', 'read-repository', 'read-meta', 'search-global']);
    for (const [tool, , args] of READS) {
      expect(risksOf(tool, args).filter((id) => !readRisks.has(id))).toEqual([]);
    }
    for (const [tool, , args] of ROWS) expect(risksOf(tool, args)).not.toEqual([]);
  });
});

describe('github — the working branches, one list', () => {
  const WORKING = `${ID_PREFIX}feature-branch-write`;

  test('the three patterns of feature-branch-write name the same branches, feat/* among them', () => {
    const entry = githubCatalog.catalog.risks.find((r) => r.id === WORKING);
    const lists = [entry!.matches].flat().map((p) => /\.branch\[([^\]]+)\]/.exec(p)?.[1]);
    expect(new Set(lists).size).toBe(1);
    expect(workingBranchesOf(githubCatalog.catalog)).toEqual(lists[0]!.split(','));
    expect(workingBranchesOf(githubCatalog.catalog)).toContain('feat/*');
  });

  test("the git remote's words list the catalog's branches, not a copy", () => {
    const ability = githubPlugin.gitRemote.abilities!.find((a) => a.risk_id === WORKING);
    expect(ability!.words).toBe(
      `push to working branches (${workingBranchesOf(githubCatalog.catalog).join(', ')})`,
    );
    expect(ability!.words).toContain('feat/*');
  });

  test('a catalog without the branch-write pattern fails at boot', () => {
    expect(() => workingBranchesOf({ service: 'github', risks: [] })).toThrow(
      /feature-branch-write/,
    );
  });
});
