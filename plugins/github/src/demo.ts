/**
 * The demo data and use cases of the `github` plugin (SDK 6, `definePluginDemo`): what the
 * test kit replays to size the default limits (risk model §4.6). Invented: Ada's shop, a
 * small web shop's repository; no real person or project.
 *
 * A busy day is one coding agent on one repository: six bugs fixed on branches of their
 * own, each after reading around it, with its pull request; reviews answered; CI watched a
 * dozen times and re-run when a job fails for nothing; two merges into main; a release.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { BRANCH_TYPE, PROTECTION_FIELD, REPOSITORY_TYPE } from './resource-types.ts';

const REPO = 'ada/shop';
const repo = { owner: 'ada', repo: 'shop' };
const branch = (name: string, protection: 'protected' | 'unprotected') => ({
  type: BRANCH_TYPE,
  ref: `${REPO}:${name}`,
  name,
  parent: REPO,
  fields: { [PROTECTION_FIELD]: protection },
});

/** `count` file reads on a branch, as an agent reads around what it changes. */
function readFiles(ref: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    tool: TOOL.getFileContents,
    args: { ...repo, path: `src/file-${index}.ts`, ref },
  }));
}

/** `count` file writes on a branch, one commit each. */
function writeFiles(branch: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    tool: TOOL.createOrUpdateFile,
    args: {
      ...repo,
      branch,
      path: `src/file-${index}.ts`,
      content: 'x',
      message: 'fix',
      sha: 'a1',
    },
  }));
}

export const githubDemo = definePluginDemo({
  resources: [
    { type: REPOSITORY_TYPE, ref: REPO, name: 'shop' },
    branch('main', 'protected'),
    branch('release/1.4', 'protected'),
    branch('feat/checkout', 'unprotected'),
    branch('fix/cart-total', 'unprotected'),
  ],
  useCases: [
    {
      id: 'fix-a-bug',
      title: 'Fix a bug on a branch of its own and open a pull request',
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.searchIssues, args: { q: 'repo:ada/shop is:open label:bug' } },
        { tool: TOOL.getIssue, args: { ...repo, issue_number: 42 } },
        { tool: TOOL.getIssueComments, args: { ...repo, issue_number: 42 } },
        { tool: TOOL.searchCode, args: { q: 'cartTotal repo:ada/shop' } },
        // An agent reads around the bug before it changes anything.
        ...readFiles('main', 15),
        { tool: TOOL.listCommits, args: { ...repo, sha: 'main' } },
        {
          tool: TOOL.createBranch,
          args: { ...repo, branch: 'fix/cart-total', from_branch: 'main' },
        },
        ...writeFiles('fix/cart-total', 4),
        {
          tool: TOOL.createPullRequest,
          args: { ...repo, title: 'Fix the cart total', head: 'fix/cart-total', base: 'main' },
        },
      ],
    },
    {
      id: 'follow-ci',
      title: 'Watch the checks of a pull request until they pass',
      runsPerBusyDay: 12,
      calls: [
        { tool: TOOL.listWorkflowRuns, args: { ...repo } },
        { tool: TOOL.getWorkflowRun, args: { ...repo, run_id: 7 } },
        { tool: TOOL.listWorkflowJobs, args: { ...repo, run_id: 7 } },
        { tool: TOOL.getJobLogs, args: { ...repo, job_id: 70 } },
        { tool: TOOL.listCommitStatuses, args: { ...repo, ref: 'fix/cart-total' } },
      ],
    },
    {
      id: 'rerun-a-flaky-job',
      title: 'Re-run the failed jobs of a run that failed for no reason of its own',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.getJobLogs, args: { ...repo, job_id: 71 } },
        { tool: TOOL.rerunFailedJobs, args: { ...repo, run_id: 7, branch: 'fix/cart-total' } },
      ],
    },
    {
      id: 'answer-a-review',
      title: 'Read a review, push the changes asked for, reply',
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.getPullRequest, args: { ...repo, pull_number: 12 } },
        { tool: TOOL.getPullRequestReviews, args: { ...repo, pull_number: 12 } },
        { tool: TOOL.getPullRequestComments, args: { ...repo, pull_number: 12 } },
        { tool: TOOL.getPullRequestFiles, args: { ...repo, pull_number: 12 } },
        ...readFiles('feat/checkout', 5),
        {
          tool: TOOL.pushFiles,
          args: {
            ...repo,
            branch: 'feat/checkout',
            message: 'review: rename the step',
            files: [
              { path: 'src/checkout.ts', content: 'a' },
              { path: 'src/checkout.test.ts', content: 'b' },
            ],
          },
        },
        {
          tool: TOOL.replyToPullRequestComment,
          args: { ...repo, pull_number: 12, comment_id: 3, body: 'Done.' },
        },
        { tool: TOOL.addIssueComment, args: { ...repo, issue_number: 12, body: 'Ready again.' } },
      ],
    },
    {
      id: 'merge-into-main',
      title: 'Merge an approved pull request into main',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.getPullRequest, args: { ...repo, pull_number: 12 } },
        {
          tool: TOOL.mergePullRequest,
          args: { ...repo, pull_number: 12, head: 'fix/cart-total', base: 'main' },
        },
      ],
    },
    {
      id: 'cut-a-release',
      title: 'Cut a release from main and publish it',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listReleases, args: { ...repo } },
        { tool: TOOL.listCommits, args: { ...repo, sha: 'main' } },
        {
          tool: TOOL.createRelease,
          args: { ...repo, tag_name: 'v1.5.0', target_commitish: 'main', draft: true },
        },
        {
          tool: TOOL.updateRelease,
          args: { ...repo, release_id: 5, target_commitish: 'main', draft: false },
        },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default githubDemo;
