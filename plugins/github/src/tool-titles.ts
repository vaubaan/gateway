/**
 * What each tool of the `github` service does, in a few words a person reads at
 * a glance (`ServicePlugin.toolTitles`) : the head of an approval request in
 * the web interface, before the resource the call resolves to. A verb and its
 * object, sentence case, no final period. For people only : never part of
 * `tools/list`, and the host decides nothing from it.
 *
 * A structural test of the gateway checks that every tool of a shipped plugin
 * has its title : a new tool is added here with its declaration.
 */

import { TOOL } from './identity.ts';

export const githubToolTitles: Readonly<Record<string, string>> = {
  [TOOL.listBranches]: 'List branches',
  [TOOL.listCommits]: 'List commits',
  [TOOL.listPullRequests]: 'List pull requests',
  [TOOL.listIssues]: 'List issues',
  [TOOL.getFileContents]: 'Read a file',
  [TOOL.getPullRequest]: 'Read a pull request',
  [TOOL.getIssue]: 'Read an issue',
  [TOOL.getCommit]: 'Read a commit',
  [TOOL.getIssueComments]: 'Read comments on an issue or pull request',
  [TOOL.getPullRequestReviews]: 'Read the reviews of a pull request',
  [TOOL.getPullRequestComments]: 'Read the code comments of a pull request',
  [TOOL.getPullRequestFiles]: 'List the files a pull request changes',
  [TOOL.searchCode]: 'Search code',
  [TOOL.searchIssues]: 'Search issues and pull requests',
  [TOOL.createBranch]: 'Create a branch',
  [TOOL.createOrUpdateFile]: 'Write a file on a branch',
  [TOOL.pushFiles]: 'Push files to a branch',
  [TOOL.createPullRequest]: 'Open a pull request',
  [TOOL.updatePullRequest]: 'Edit a pull request or mark it ready',
  [TOOL.addIssueComment]: 'Comment on an issue or pull request',
  [TOOL.replyToPullRequestComment]: 'Reply to a pull request code comment',
  [TOOL.addLabels]: 'Add labels to an issue or pull request',
  [TOOL.updateIssue]: "Edit an issue's title, body or type",
  [TOOL.listWorkflows]: 'List workflows',
  [TOOL.listWorkflowRuns]: 'List workflow runs',
  [TOOL.getWorkflowRun]: 'Read a workflow run',
  [TOOL.listWorkflowJobs]: 'List the jobs of a workflow run',
  [TOOL.getJobLogs]: 'Read the log of a workflow job',
  [TOOL.listRunArtifacts]: 'List the artifacts of a workflow run',
  [TOOL.readArtifact]: 'Read an artifact of a workflow run',
  [TOOL.runWorkflow]: 'Start a workflow',
  [TOOL.rerunWorkflowRun]: 'Re-run a workflow run',
  [TOOL.rerunFailedJobs]: 'Re-run the failed jobs of a workflow run',
  [TOOL.cancelWorkflowRun]: 'Cancel a workflow run',
  [TOOL.deleteArtifact]: 'Delete an artifact of a workflow run',
  [TOOL.listDeployments]: 'List the deployments of a repository',
  [TOOL.listDeploymentStatuses]: 'List the statuses of a deployment',
  [TOOL.listEnvironments]: 'List the environments of a repository',
  [TOOL.listPendingDeployments]: 'List the environments a workflow run waits on',
  [TOOL.reviewPendingDeployments]: 'Review a run waiting on an environment',
  [TOOL.listSecrets]: 'List the secret names of a repository',
  [TOOL.setSecret]: 'Set a secret of a repository',
  [TOOL.deleteSecret]: 'Delete a secret of a repository',
  [TOOL.listVariables]: 'List the variables of a repository',
  [TOOL.getVariable]: 'Read a variable of a repository',
  [TOOL.setVariable]: 'Write a variable of a repository',
  [TOOL.deleteVariable]: 'Delete a variable of a repository',
  [TOOL.listCommitStatuses]: 'Read the statuses of a commit',
  [TOOL.getBranchProtection]: 'Read the protection of a branch',
  [TOOL.mergePullRequest]: 'Merge a pull request',
  [TOOL.deleteFile]: 'Delete a file on a branch',
  [TOOL.updateBranchProtection]: 'Change the protection of a branch',
  [TOOL.listReleases]: 'List releases',
  [TOOL.listTags]: 'List tags',
  [TOOL.createRelease]: 'Create a release',
  [TOOL.deleteRelease]: 'Delete a release',
  [TOOL.getReleaseByTag]: 'Read a release by its tag',
  [TOOL.getLatestRelease]: 'Read the latest release',
  [TOOL.updateRelease]: 'Edit or publish a release',
  [TOOL.uploadReleaseAsset]: 'Upload a file to a release',
  [TOOL.deleteReleaseAsset]: 'Delete a file of a release',
  // The two tools of the git remote : never in `tools/list`, shown on approval
  // requests and in the activity.
  [TOOL.gitFetch]: 'Clone or fetch with git',
  [TOOL.gitPush]: 'Push with git',
};
