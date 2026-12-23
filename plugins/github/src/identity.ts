/**
 * Identity of the `github` service — the one place its id and its tool
 * names are written.
 *
 * Handbook : docs/handbook/services/github.md ; guide : plugins/README.md, step 1.
 *
 * `SERVICE_ID` is also written as `service:` and as the prefix of every id
 * in `actions.yaml`, and in the package name. Everything else — the
 * plugin id, the tool names, the resources
 * discovery returns, the credential kind check — is derived from this module.
 */

/** The service id. */
export const SERVICE_ID = 'github';

/**
 * `github__`, prepended to every tool name : what `toolPrefixFor(SERVICE_ID)`
 * writes (a test holds the two equal). Spelled as a template so that each
 * name of `TOOL` keeps its literal type : the tool is the discriminant of a
 * checked call (`call.ts`, `git-call.ts`), and a `string` would discriminate
 * nothing.
 */
export const TOOL_PREFIX = `${SERVICE_ID}__` as const;

/**
 * The tool names : the 61 MCP tools in the order `tools.ts` declares them,
 * then the git remote's two, which are never in `tools/list` (the host's git
 * door calls them, spec §4.1 ter).
 */
export const TOOL = {
  listBranches: `${TOOL_PREFIX}list_branches`,
  listCommits: `${TOOL_PREFIX}list_commits`,
  listPullRequests: `${TOOL_PREFIX}list_pull_requests`,
  listIssues: `${TOOL_PREFIX}list_issues`,
  getFileContents: `${TOOL_PREFIX}get_file_contents`,
  getPullRequest: `${TOOL_PREFIX}get_pull_request`,
  getIssue: `${TOOL_PREFIX}get_issue`,
  getCommit: `${TOOL_PREFIX}get_commit`,
  getIssueComments: `${TOOL_PREFIX}get_issue_comments`,
  getPullRequestReviews: `${TOOL_PREFIX}get_pull_request_reviews`,
  getPullRequestComments: `${TOOL_PREFIX}get_pull_request_comments`,
  getPullRequestFiles: `${TOOL_PREFIX}get_pull_request_files`,
  searchCode: `${TOOL_PREFIX}search_code`,
  searchIssues: `${TOOL_PREFIX}search_issues`,
  createBranch: `${TOOL_PREFIX}create_branch`,
  createOrUpdateFile: `${TOOL_PREFIX}create_or_update_file`,
  pushFiles: `${TOOL_PREFIX}push_files`,
  createPullRequest: `${TOOL_PREFIX}create_pull_request`,
  updatePullRequest: `${TOOL_PREFIX}update_pull_request`,
  addIssueComment: `${TOOL_PREFIX}add_issue_comment`,
  replyToPullRequestComment: `${TOOL_PREFIX}reply_to_pull_request_comment`,
  addLabels: `${TOOL_PREFIX}add_labels`,
  updateIssue: `${TOOL_PREFIX}update_issue`,
  listWorkflows: `${TOOL_PREFIX}list_workflows`,
  listWorkflowRuns: `${TOOL_PREFIX}list_workflow_runs`,
  getWorkflowRun: `${TOOL_PREFIX}get_workflow_run`,
  listWorkflowJobs: `${TOOL_PREFIX}list_workflow_jobs`,
  getJobLogs: `${TOOL_PREFIX}get_job_logs`,
  listRunArtifacts: `${TOOL_PREFIX}list_run_artifacts`,
  readArtifact: `${TOOL_PREFIX}read_artifact`,
  runWorkflow: `${TOOL_PREFIX}run_workflow`,
  rerunWorkflowRun: `${TOOL_PREFIX}rerun_workflow_run`,
  rerunFailedJobs: `${TOOL_PREFIX}rerun_failed_jobs`,
  cancelWorkflowRun: `${TOOL_PREFIX}cancel_workflow_run`,
  deleteArtifact: `${TOOL_PREFIX}delete_artifact`,
  listDeployments: `${TOOL_PREFIX}list_deployments`,
  listDeploymentStatuses: `${TOOL_PREFIX}list_deployment_statuses`,
  listEnvironments: `${TOOL_PREFIX}list_environments`,
  listPendingDeployments: `${TOOL_PREFIX}list_pending_deployments`,
  reviewPendingDeployments: `${TOOL_PREFIX}review_pending_deployments`,
  listSecrets: `${TOOL_PREFIX}list_secrets`,
  setSecret: `${TOOL_PREFIX}set_secret`,
  deleteSecret: `${TOOL_PREFIX}delete_secret`,
  listVariables: `${TOOL_PREFIX}list_variables`,
  getVariable: `${TOOL_PREFIX}get_variable`,
  setVariable: `${TOOL_PREFIX}set_variable`,
  deleteVariable: `${TOOL_PREFIX}delete_variable`,
  listCommitStatuses: `${TOOL_PREFIX}list_commit_statuses`,
  getBranchProtection: `${TOOL_PREFIX}get_branch_protection`,
  mergePullRequest: `${TOOL_PREFIX}merge_pull_request`,
  deleteFile: `${TOOL_PREFIX}delete_file`,
  updateBranchProtection: `${TOOL_PREFIX}update_branch_protection`,
  listReleases: `${TOOL_PREFIX}list_releases`,
  listTags: `${TOOL_PREFIX}list_tags`,
  createRelease: `${TOOL_PREFIX}create_release`,
  deleteRelease: `${TOOL_PREFIX}delete_release`,
  getReleaseByTag: `${TOOL_PREFIX}get_release_by_tag`,
  getLatestRelease: `${TOOL_PREFIX}get_latest_release`,
  updateRelease: `${TOOL_PREFIX}update_release`,
  uploadReleaseAsset: `${TOOL_PREFIX}upload_release_asset`,
  deleteReleaseAsset: `${TOOL_PREFIX}delete_release_asset`,
  gitFetch: `${TOOL_PREFIX}git_fetch`,
  gitPush: `${TOOL_PREFIX}git_push`,
} as const;

/** The key of a branch's metadata set by discovery on the repository's default branch. */
export const DEFAULT_BRANCH_MARK = 'default';
