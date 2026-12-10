/**
 * The permissions of a fine-grained personal access token, as GitHub's token
 * page names them, each with the tools of this plugin it serves. The one
 * declaration the connect page's guide is built from : `definePlugin` checks
 * that every tool is served by at least one of them. Kept in alphabetical
 * order, the order of GitHub's token page, so the guide reads down it.
 *
 * Handbook : docs/handbook/services/github.md.
 */

import type { TokenPermission } from '@vaubaan/plugin-sdk';

import { HTTP_FORBIDDEN } from './api.ts';
import { TOOL } from './identity.ts';

export const GITHUB_TOKEN_PERMISSIONS: readonly TokenPermission[] = [
  // Write: starting, re-running and cancelling a run, deleting an artifact (risk model §7.2bis).
  // Read: the environments and what a run waits on, as GitHub's reference lists them.
  {
    name: 'Actions',
    access: 'read-write',
    tools: [
      TOOL.listWorkflows,
      TOOL.listWorkflowRuns,
      TOOL.getWorkflowRun,
      TOOL.listWorkflowJobs,
      TOOL.getJobLogs,
      TOOL.listRunArtifacts,
      TOOL.readArtifact,
      TOOL.runWorkflow,
      TOOL.rerunWorkflowRun,
      TOOL.rerunFailedJobs,
      TOOL.cancelWorkflowRun,
      TOOL.deleteArtifact,
      TOOL.listEnvironments,
      TOOL.listPendingDeployments,
    ],
  },
  {
    name: 'Administration',
    access: 'read-write',
    tools: [TOOL.getBranchProtection, TOOL.updateBranchProtection],
  },
  { name: 'Commit statuses', access: 'read', tools: [TOOL.listCommitStatuses] },
  {
    name: 'Contents',
    access: 'read-write',
    tools: [
      TOOL.listBranches,
      TOOL.listCommits,
      TOOL.getFileContents,
      TOOL.getCommit,
      TOOL.searchCode,
      TOOL.listReleases,
      TOOL.gitFetch,
      TOOL.createBranch,
      TOOL.createOrUpdateFile,
      TOOL.pushFiles,
      TOOL.deleteFile,
      TOOL.mergePullRequest,
      TOOL.createRelease,
      TOOL.deleteRelease,
      // A release read, edited or published, a file uploaded (at uploads.github.com) or
      // deleted : Contents, as GitHub's fine-grained permission table lists them.
      TOOL.getReleaseByTag,
      TOOL.getLatestRelease,
      TOOL.updateRelease,
      TOOL.uploadReleaseAsset,
      TOOL.deleteReleaseAsset,
      TOOL.gitPush,
    ],
  },
  // Write: reviewing a run waiting on an environment (risk model §7.2bis); no tool creates
  // a deployment or a deployment status.
  {
    name: 'Deployments',
    access: 'read-write',
    tools: [TOOL.listDeployments, TOOL.listDeploymentStatuses, TOOL.reviewPendingDeployments],
  },
  {
    name: 'Issues',
    access: 'read-write',
    tools: [
      TOOL.listIssues,
      TOOL.getIssue,
      TOOL.getIssueComments,
      TOOL.searchIssues,
      TOOL.addIssueComment,
      TOOL.addLabels,
      TOOL.updateIssue,
    ],
  },
  // GitHub grants Metadata (read) to every fine-grained token by itself.
  { name: 'Metadata', access: 'read', tools: [TOOL.listTags] },
  {
    name: 'Pull requests',
    access: 'read-write',
    tools: [
      TOOL.listPullRequests,
      TOOL.getPullRequest,
      TOOL.getPullRequestReviews,
      TOOL.getPullRequestComments,
      TOOL.getPullRequestFiles,
      TOOL.createPullRequest,
      TOOL.updatePullRequest,
      TOOL.replyToPullRequestComment,
      TOOL.mergePullRequest,
    ],
  },
  // The repository's Actions secrets : their names read, one set (sealed with the repository's
  // public key, read with Secrets read) or deleted. An environment's are not reached : they
  // would need Environments, which also changes its protection rules.
  {
    name: 'Secrets',
    access: 'read-write',
    tools: [TOOL.listSecrets, TOOL.setSecret, TOOL.deleteSecret],
  },
  {
    name: 'Variables',
    access: 'read-write',
    tools: [TOOL.listVariables, TOOL.getVariable, TOOL.setVariable, TOOL.deleteVariable],
  },
  // A write under .github/workflows/ — by a file tool or a git push — needs it.
  {
    name: 'Workflows',
    access: 'read-write',
    tools: [TOOL.createOrUpdateFile, TOOL.pushFiles, TOOL.deleteFile, TOOL.gitPush],
  },
];

/**
 * GitHub's words for a token that lacks a permission: the REST API's
 * "Resource not accessible by personal access token", and the git push's
 * "refusing to allow a Personal Access Token to create or update workflow …
 * without `workflows` permission".
 */
const MISSING_PERMISSION_WORDS =
  /Resource not accessible by personal access token|without [`'"]?workflows[`'"]? permission|refusing to allow a Personal Access Token/i;

/** Whether GitHub refused a call for a permission the token lacks. A 403 for any other reason is not this. */
export function isMissingPermissionRefusal(status: number | null, message: string): boolean {
  return (status === null || status === HTTP_FORBIDDEN) && MISSING_PERMISSION_WORDS.test(message);
}

/** Longest part of GitHub's message the refusal quotes. */
const MAX_QUOTED_GITHUB_MESSAGE = 200;

/**
 * What a REST call refused for a missing permission tells: the permissions
 * of `tool` as GitHub's token page words them (`Commit statuses: Read-only`), to add
 * to the same token. A fine-grained token is edited in place at GitHub: no
 * new token, no reconnection.
 */
export function missingPermissionSentence(tool: string, githubSaid: string): string {
  const said = (githubSaid.split('\n')[0] ?? '').slice(0, MAX_QUOTED_GITHUB_MESSAGE);
  const words = GITHUB_TOKEN_PERMISSIONS.filter((p) => p.tools.includes(tool)).map(
    (p) =>
      `${p.name}: ${p.access === 'read' ? 'Read-only' : 'Read and write'}` +
      (p.name === 'Workflows' ? ' for a change under .github/workflows/' : ''),
  );
  const add = words.length > 0 ? words.join(', and ') : 'the permission this call needs';
  return `${tool} was refused by GitHub for a permission the account's token lacks (GitHub: “${said}”). Add ${add} to the token at GitHub — Settings › Developer settings › Fine-grained tokens › the token › Edit — then call again: the same token keeps working, no reconnection.`;
}
