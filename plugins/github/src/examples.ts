/**
 * Representative calls of every tool of the `github` service
 * (`ServicePlugin.examples`) : the samples the plugin's tests run through the
 * kit and the site splits when it builds (ADR
 * plugin-contract-and-credential-spec, amendment 2026-11-05).
 *
 * Branches are a working one and protected ones, so a write on each (`branch-write`,
 * `protected-branch-write`) is exercised.
 */
import { qualifiedRef, samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { DEFAULT_BRANCH_MARK, SERVICE_ID, TOOL } from './identity.ts';
import { BRANCH_TYPE, PROTECTION_FIELD } from './resource-types.ts';

/** The working branch of the samples. */
const feature = 'feature/test';

/** A branch of `acme/app` as discovery lists it, protected at GitHub unless it is the working one. */
function exampleBranch(name: string, isDefault: boolean): Resource {
  return {
    service: SERVICE_ID,
    ref: qualifiedRef('acme/app', name),
    displayName: name,
    type: BRANCH_TYPE,
    fields: { [PROTECTION_FIELD]: name === feature ? 'unprotected' : 'protected' },
    metadata: {
      repository: 'acme/app',
      [DEFAULT_BRANCH_MARK]: isDefault,
    },
  };
}

/**
 * The branches of `acme/app` the samples run on, the repository read off them (no
 * account is given): its default branch, a working one, a release one.
 */
export const EXAMPLE_BRANCHES: readonly Resource[] = [
  exampleBranch('main', true),
  exampleBranch('feature/test', false),
  exampleBranch('release-2026', false),
];

const repo = { owner: 'acme', repo: 'app' };

/** One ref update of a push, as the host's review hands it to the git remote. */
function gitUpdate(
  ref: string,
  kind: 'create' | 'force' | 'delete',
  files: readonly string[] = ['a.ts'],
  reads: readonly string[] = [],
) {
  return {
    ref,
    old: kind === 'create' ? null : 'a'.repeat(40),
    new: kind === 'delete' ? null : 'b'.repeat(40),
    kind,
    commits: kind === 'delete' ? 0 : 1,
    files: kind === 'delete' ? [] : [...files],
    workflow_files: files.filter((f) => f.startsWith('.github/workflows/')),
    reads: kind === 'delete' ? [] : [...reads],
  };
}

export const githubExamples: ToolSamples = samplesOn(EXAMPLE_BRANCHES, {
  [TOOL.listBranches]: [
    { args: { ...repo } },
    // Another repository than the account's: refused as unknown, nothing said of the account's.
    { args: { owner: 'acme', repo: 'lib' }, expectDenied: true },
  ],
  [TOOL.listCommits]: [
    { args: { ...repo } },
    { args: { ...repo, sha: feature } },
    // A full commit id names no branch: a read of the whole repository.
    { args: { ...repo, sha: '0123456789abcdef0123456789abcdef01234567' } },
  ],
  [TOOL.listPullRequests]: [{ args: { ...repo, state: 'open' } }],
  [TOOL.listIssues]: [{ args: { ...repo } }],
  [TOOL.getFileContents]: [
    { args: { ...repo, path: 'README.md' } },
    { args: { ...repo, path: 'src/a.ts', ref: 'main' } },
    { args: { ...repo, path: 'src/a.ts', ref: '0123456789abcdef0123456789abcdef01234567' } },
  ],
  [TOOL.getPullRequest]: [{ args: { ...repo, pull_number: 1 } }],
  [TOOL.getIssue]: [{ args: { ...repo, issue_number: 1 } }],
  [TOOL.getCommit]: [{ args: { ...repo, sha: 'deadbeef' } }],
  [TOOL.getIssueComments]: [
    { args: { ...repo, issue_number: 1 } },
    { args: { ...repo, issue_number: 1, per_page: 100, page: 2 } },
    { args: { ...repo, issue_number: 1, per_page: 101 }, expectDenied: true },
  ],
  [TOOL.getPullRequestReviews]: [{ args: { ...repo, pull_number: 1 } }],
  [TOOL.getPullRequestComments]: [{ args: { ...repo, pull_number: 1, per_page: 50 } }],
  [TOOL.getPullRequestFiles]: [{ args: { ...repo, pull_number: 1 } }],
  [TOOL.searchCode]: [{ args: { q: 'foo' } }],
  [TOOL.searchIssues]: [{ args: { q: 'foo' } }],
  [TOOL.createBranch]: [
    { args: { ...repo, branch: feature } },
    { args: { ...repo, branch: 'release-2026' } },
  ],
  [TOOL.createOrUpdateFile]: [
    { args: { ...repo, branch: feature, path: 'src/a.ts', content: 'x', message: 'm' } },
    { args: { ...repo, branch: 'main', path: 'README.md', content: 'x', message: 'm' } },
    {
      args: {
        ...repo,
        branch: feature,
        path: '.github/workflows/ci.yml',
        content: 'x',
        message: 'm',
      },
    },
  ],
  [TOOL.pushFiles]: [
    {
      args: {
        ...repo,
        branch: feature,
        message: 'm',
        files: [
          { path: 'a.ts', content: '1' },
          { path: 'b.ts', content: '2' },
        ],
      },
    },
    // On main, which GitHub protects: `protected-branch-write`.
    { args: { ...repo, branch: 'main', message: 'm', files: [{ path: 'a.ts', content: '1' }] } },
    {
      args: {
        ...repo,
        branch: feature,
        message: 'm',
        files: [{ path: '.github/workflows/ci.yml', content: 'on: push' }],
      },
    },
  ],
  [TOOL.createPullRequest]: [{ args: { ...repo, title: 't', head: feature, base: 'main' } }],
  [TOOL.updatePullRequest]: [
    { args: { ...repo, pull_number: 1, draft: false } },
    { args: { ...repo, pull_number: 1, title: 't', body: '' } },
    { args: { ...repo, pull_number: 1, base: 'main' } },
    { args: { ...repo, pull_number: 1, draft: 'no' }, expectDenied: true },
    { args: { ...repo, pull_number: 1 }, expectDenied: true },
  ],
  [TOOL.addIssueComment]: [{ args: { ...repo, issue_number: 1, body: 'b' } }],
  [TOOL.replyToPullRequestComment]: [
    { args: { ...repo, pull_number: 1, comment_id: 42, body: 'Done.' } },
    { args: { ...repo, pull_number: 1, comment_id: 42, body: ' ' }, expectDenied: true },
  ],
  [TOOL.addLabels]: [
    { args: { ...repo, issue_number: 1, labels: ['e2e'] } },
    { args: { ...repo, issue_number: 1, labels: ['bug', 'needs review'] } },
  ],
  [TOOL.updateIssue]: [
    { args: { ...repo, issue_number: 1, title: 't' } },
    { args: { ...repo, issue_number: 1, body: '' } },
    { args: { ...repo, issue_number: 1, type: null } },
    { args: { ...repo, issue_number: 1, issue_title: 't' }, expectDenied: true },
  ],
  [TOOL.listWorkflows]: [{ args: { ...repo } }],
  [TOOL.listWorkflowRuns]: [
    { args: { ...repo } },
    { args: { ...repo, workflow_id: 'ci.yml' } },
    { args: { ...repo, head_sha: 'a'.repeat(40), event: 'push', branch: 'main' } },
    { args: { ...repo, head_sha: 'HEAD' }, expectDenied: true },
  ],
  [TOOL.getWorkflowRun]: [{ args: { ...repo, run_id: 7 } }],
  [TOOL.listWorkflowJobs]: [
    { args: { ...repo, run_id: 7 } },
    { args: { ...repo, run_id: 7, filter: 'all' } },
  ],
  [TOOL.getJobLogs]: [
    { args: { ...repo, job_id: 9 } },
    { args: { ...repo, job_id: 9, max_bytes: 1024, tail: true } },
  ],
  [TOOL.listRunArtifacts]: [
    { args: { ...repo, run_id: 7, branch: feature } },
    { args: { ...repo, run_id: 7, branch: 'main', per_page: 10 } },
    { args: { ...repo, run_id: 7 }, expectDenied: true },
  ],
  [TOOL.readArtifact]: [
    { args: { ...repo, artifact_id: 11, branch: feature } },
    { args: { ...repo, artifact_id: 11, branch: 'main', path: 'report/summary.txt' } },
    { args: { ...repo, artifact_id: 11, branch: 'main', path: 'report/' }, expectDenied: true },
  ],
  [TOOL.runWorkflow]: [
    { args: { ...repo, workflow_id: 'deploy.yml' } },
    { args: { ...repo, workflow_id: 7, ref: feature, inputs: { dry_run: true, target: 'x' } } },
    { args: { ...repo, workflow_id: 'deploy.yml', ref: 'a'.repeat(40) }, expectDenied: true },
  ],
  [TOOL.rerunWorkflowRun]: [
    { args: { ...repo, run_id: 7, branch: feature } },
    { args: { ...repo, run_id: 7 }, expectDenied: true },
  ],
  [TOOL.rerunFailedJobs]: [
    { args: { ...repo, run_id: 7, branch: 'main', enable_debug_logging: true } },
  ],
  [TOOL.cancelWorkflowRun]: [{ args: { ...repo, run_id: 7, branch: feature } }],
  [TOOL.deleteArtifact]: [{ args: { ...repo, artifact_id: 11, branch: feature } }],
  [TOOL.listDeployments]: [
    { args: { ...repo } },
    { args: { ...repo, environment: 'production', ref: 'main', per_page: 10 } },
    { args: { ...repo, ref: 'a..b' }, expectDenied: true },
  ],
  [TOOL.listDeploymentStatuses]: [{ args: { ...repo, deployment_id: 5 } }],
  [TOOL.listEnvironments]: [{ args: { ...repo } }],
  [TOOL.listPendingDeployments]: [{ args: { ...repo, run_id: 7 } }],
  [TOOL.reviewPendingDeployments]: [
    {
      args: {
        ...repo,
        run_id: 7,
        branch: 'main',
        environment: 'production',
        state: 'approved',
        comment: 'Checks green.',
      },
    },
    {
      args: {
        ...repo,
        run_id: 7,
        branch: feature,
        environment: 'staging',
        state: 'rejected',
        comment: 'No.',
      },
    },
    {
      args: { ...repo, run_id: 7, environment: 'production', state: 'approved', comment: 'x' },
      expectDenied: true,
    },
  ],
  [TOOL.listSecrets]: [{ args: { ...repo } }],
  [TOOL.setSecret]: [
    { args: { ...repo, name: 'NPM_TOKEN', value: 'example-not-a-token' } },
    { args: { ...repo, name: 'GITHUB_TOKEN', value: 'x' }, expectDenied: true },
  ],
  [TOOL.deleteSecret]: [{ args: { ...repo, name: 'NPM_TOKEN' } }],
  [TOOL.listVariables]: [{ args: { ...repo, per_page: 50 } }],
  [TOOL.getVariable]: [{ args: { ...repo, name: 'DEPLOY_REGION' } }],
  [TOOL.setVariable]: [
    { args: { ...repo, name: 'DEPLOY_REGION', value: 'eu-west-3' } },
    { args: { ...repo, name: '1_REGION', value: 'x' }, expectDenied: true },
  ],
  [TOOL.deleteVariable]: [{ args: { ...repo, name: 'DEPLOY_REGION' } }],
  [TOOL.listCommitStatuses]: [{ args: { ...repo, ref: 'a'.repeat(40) } }],
  [TOOL.getBranchProtection]: [{ args: { ...repo, branch: 'main' } }],
  [TOOL.mergePullRequest]: [
    { args: { ...repo, pull_number: 1, head: feature } },
    { args: { ...repo, pull_number: 1, head: feature, base: 'release-2026' } },
    // Into the working branch: a write on a branch GitHub does not protect.
    { args: { ...repo, pull_number: 2, head: 'release-2026', base: feature } },
  ],
  [TOOL.deleteFile]: [
    { args: { ...repo, branch: feature, path: 'a.ts', message: 'm', sha: 'd' } },
    { args: { ...repo, branch: 'main', path: 'old.ts', message: 'm', sha: 'd' } },
    {
      args: { ...repo, branch: feature, path: '.github/workflows/ci.yml', message: 'm', sha: 'd' },
    },
  ],
  [TOOL.updateBranchProtection]: [{ args: { ...repo, branch: 'main' } }],
  [TOOL.listReleases]: [{ args: { ...repo } }],
  [TOOL.listTags]: [{ args: { ...repo } }],
  [TOOL.createRelease]: [{ args: { ...repo, tag_name: 'v1.0.0' } }],
  [TOOL.deleteRelease]: [{ args: { ...repo, release_id: 1 } }],
  [TOOL.getReleaseByTag]: [{ args: { ...repo, tag: 'v1.0.0' } }],
  [TOOL.getLatestRelease]: [{ args: { ...repo } }],
  [TOOL.updateRelease]: [
    { args: { ...repo, release_id: 1, target_commitish: 'main', body: 'Notes.' } },
    { args: { ...repo, release_id: 1, target_commitish: 'main', draft: false } },
    // Cut from a branch no label of the mission holds : a release is the whole repository's.
    { args: { ...repo, release_id: 1, target_commitish: 'feature/gone', draft: false } },
    {
      args: { ...repo, release_id: 1, target_commitish: 'a..b', draft: false },
      expectDenied: true,
    },
  ],
  [TOOL.uploadReleaseAsset]: [
    {
      args: {
        ...repo,
        release_id: 1,
        target_commitish: 'release-2026',
        name: 'app.tar.gz',
        content_base64: 'aGVsbG8=',
      },
    },
  ],
  [TOOL.deleteReleaseAsset]: [
    { args: { ...repo, release_id: 1, target_commitish: 'a'.repeat(40), asset_id: 7 } },
  ],
  // The git remote's two tools : their arguments are the host's review.
  [TOOL.gitFetch]: [
    { args: { repository: 'acme/app', step: 'pack' } },
    { args: { repository: 'acme/lib', step: 'pack' }, expectDenied: true },
  ],
  [TOOL.gitPush]: [
    {
      args: {
        repository: 'acme/app',
        updates: [
          // Built on main, whose commits it copies: main is read.
          gitUpdate('refs/heads/feature/test', 'create', ['a.ts'], ['main']),
          gitUpdate('refs/heads/main', 'force', ['.github/workflows/ci.yml']),
          gitUpdate('refs/heads/feature/old', 'delete'),
          gitUpdate('refs/tags/v1.0.0', 'create'),
          gitUpdate('refs/tags/v0.9.0', 'force'),
        ],
      },
    },
    {
      args: { repository: 'acme/app', updates: [gitUpdate('refs/notes/x', 'create')] },
      expectDenied: true,
    },
  ],
});
