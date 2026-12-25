/**
 * How the `github` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7, §7.2bis, §7.4.
 * Handbook : docs/handbook/services/github.md.
 *
 * Pure: no IO, no credential. The arguments are read once, by `readGithubCall` and
 * `readGitCall` (the same readers the dispatcher sends from), so what is judged is what is
 * sent. An account is one repository, the root; its branches are under it (`acme/web:main`).
 *
 * - A call that names a branch, or defaults to one, has a part on that branch: a write, a
 *   read of its files or commits, a merge into it, its protection, a CI act on its runs.
 * - A call that covers the whole repository has a part on the root: issues, pull requests,
 *   releases, tags, runs read, secrets and variables, commits by id, the branch list, a fetch,
 *   creating a branch. Opening a pull request also has a part on its head and its base.
 * - A write on a branch (a commit, a file, a merge into it, a push or a deletion with git) is
 *   `protected-branch-write` on a protected branch and `branch-write` on any other
 *   (`isProtectedBranch`, risk model §7.4): read from GitHub's facts, never from the name.
 * - A branch name is the part's resource as GitHub spells it: no name is "any" any more.
 */

import {
  declinedOf,
  NAME_FIELD,
  type Part,
  type PartsAccount,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import {
  isWorkflowPath,
  readGithubCall,
  repoFullName,
  type GithubCall,
  type RepoTarget,
} from './call.ts';
import { GITHUB_REPOSITORY_FIELD } from './credential.ts';
import { isGitTool, readGitCall, type GitCall, type GitTargetUpdate } from './git-call.ts';
import { DEFAULT_BRANCH_MARK, SERVICE_ID, TOOL } from './identity.ts';
import { edits, publishes } from './release-call.ts';
import { BRANCH_TYPE, PROTECTION_FIELD, REPOSITORY_TYPE } from './resource-types.ts';
import { branchRefOf, githubScopeOf, repositoryOfBranches, type GithubScope } from './scope.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

/** The actions, by what they do. */
export const ACTION = {
  // On the repository.
  readRepository: a('read-repository'),
  readMeta: a('read-meta'),
  searchGlobal: a('search-global'),
  branchCreate: a('branch-create'),
  prWrite: a('pr-write'),
  commentWrite: a('comment-write'),
  labelWrite: a('label-write'),
  issueWrite: a('issue-write'),
  createRelease: a('create-release'),
  deleteRelease: a('delete-release'),
  releaseEdit: a('release-edit'),
  releasePublish: a('release-publish'),
  releaseAssetUpload: a('release-asset-upload'),
  releaseAssetDelete: a('release-asset-delete'),
  secretWrite: a('secret-write'),
  secretDelete: a('secret-delete'),
  variableWrite: a('variable-write'),
  variableDelete: a('variable-delete'),
  gitPushTag: a('git-push-tag'),
  forcePushTag: a('force-push-tag'),
  tagWrite: a('tag-write'),
  // On a branch.
  readCode: a('read-code'),
  branchWrite: a('branch-write'),
  protectedBranchWrite: a('protected-branch-write'),
  bulkFileWrite: a('bulk-file-write'),
  workflowWriteViaFile: a('workflow-write-via-file'),
  workflowStart: a('workflow-start'),
  workflowRerun: a('workflow-rerun'),
  workflowCancel: a('workflow-cancel'),
  artifactDelete: a('artifact-delete'),
  deploymentReview: a('deployment-review'),
  createPr: a('create-pr'),
  branchProtectionWrite: a('branch-protection-write'),
  gitPush: a('git-push'),
  forcePush: a('force-push'),
  branchDelete: a('branch-delete'),
} as const;

interface Parts {
  readonly root: string;
  readonly out: Part[];
}

function onRoot(p: Parts, action: string): void {
  p.out.push({ type: REPOSITORY_TYPE, resource: p.root, action });
}

function onBranch(
  p: Parts,
  target: RepoTarget,
  branch: string,
  action: string,
  fields?: Readonly<Record<string, string>>,
): void {
  p.out.push({
    type: BRANCH_TYPE,
    resource: branchRefOf(target, branch),
    action,
    ...(fields !== undefined ? { fields } : {}),
  });
}

/**
 * Whether a write on `branch` is one on a protected branch (risk model §7.4, P934): read from
 * the facts discovery gave the branch, never from its name. A branch the account lists is
 * protected when its `protection` field does not read `unprotected` (GitHub's answer to
 * `GET …/branches?protected=true`, branch protections and rulesets alike; a branch
 * `create_branch` made, `protected` until discovery reads it) or when discovery marked it the
 * default branch. A branch the account does not list is protected: one a push creates (an empty
 * repository's first one included) until the discovery the push schedules reads its facts, as
 * a classic protection by pattern cannot be read for a branch that does not exist yet.
 */
function isProtectedBranch(listed: Resource | undefined): boolean {
  if (listed === undefined) return true;
  return (
    listed.fields?.[PROTECTION_FIELD] !== 'unprotected' ||
    listed.metadata?.[DEFAULT_BRANCH_MARK] === true
  );
}

/** The action of a write on a branch: `protected-branch-write` on a protected one, else `branch-write`. */
function writeActionOn(scope: Pick<GithubScope, 'branches'>, resource: string): string {
  const listed = scope.branches.find((r) => r.ref === resource);
  return isProtectedBranch(listed) ? ACTION.protectedBranchWrite : ACTION.branchWrite;
}

function dedup(parts: readonly Part[]): Part[] {
  const seen = new Set<string>();
  return parts.filter((part) => {
    const key = `${part.action}\u0000${part.resource}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Entry point: `resources` are the account's branches the host knows; the account's
 * repository is its form field (read off the branches when no account is given: the
 * samples, the site).
 */
export function partsOfGithub(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
): PartsOutcome {
  const repository =
    account === undefined
      ? repositoryOfBranches(resources)
      : repoFullName(account.fields[GITHUB_REPOSITORY_FIELD]);
  const scope = githubScopeOf(repository, resources);
  if (isGitTool(tool)) {
    const git = readGitCall(tool, args, scope);
    if ('denied' in git) return declinedOf(git);
    return { parts: gitPartsOf(git, scope) };
  }
  const call = readGithubCall(tool, args, scope);
  if ('denied' in call) return declinedOf(call);
  return partsOfCall(call, repository, scope);
}

/**
 * The parts of a git fetch or push. `scope.branches`: the branches the account lists, which
 * tell a protected branch from another (`isProtectedBranch`) and a branch the push creates
 * from one it does not list yet (`createdBranchFields`).
 */
export function gitPartsOf(call: GitCall, scope: Pick<GithubScope, 'branches'>): Part[] {
  const p: Parts = { root: call.target.ref, out: [] };
  if (call.tool === TOOL.gitFetch) {
    onRoot(p, ACTION.readRepository);
    return p.out;
  }
  for (const update of call.updates) gitUpdateParts(p, call.target, update, scope);
  return dedup(p.out);
}

/**
 * The rule fields of a branch the push creates and the account does not list (P934): its name,
 * and `protected`, the value under which every rule on protection treats it as the strictest
 * case (risk model §6.4), as `created.ts` records a branch `create_branch` made: a classic
 * protection by pattern cannot be read for a branch that does not exist yet, so the branch
 * counts as protected until the discovery the push schedules reads GitHub's fact.
 *
 * "Creates" is GitHub's word, never the client's: the host builds the precheck's updates on
 * the refs GitHub advertises (`provisional`, command-list.ts) and the decision's on the review,
 * which reads each ref at GitHub and refuses a stale `old` (`git-review.ts`): `kind: 'create'`
 * reaches here only for a ref GitHub does not hold. A branch GitHub holds and the account does
 * not list yet gets no field: it may be protected, so its rules stay undecidable (closed), and
 * the host says it is not discovered yet (`reach-ask.ts`). A listed branch keeps its facts:
 * a part's fields would win over them.
 */
function createdBranchFields(
  ref: GitTargetUpdate,
  listed: Resource | undefined,
): Readonly<Record<string, string>> | undefined {
  if (ref.update.kind !== 'create' || listed !== undefined) return undefined;
  return { [NAME_FIELD]: ref.name, [PROTECTION_FIELD]: 'protected' };
}

function gitUpdateParts(
  p: Parts,
  target: RepoTarget,
  ref: GitTargetUpdate,
  scope: Pick<GithubScope, 'branches'>,
): void {
  const { update } = ref;
  // The branches its commits come from are read, a tag's as a branch's (risk model §2.1,
  // `provenance`); a delete copies nothing and reads none.
  for (const source of update.reads) onBranch(p, target, source, ACTION.readCode);
  if (ref.refKind !== 'branch') {
    // A tag names a commit, never a branch: a root action (risk model §7.4).
    onRoot(p, ACTION.gitPushTag);
    onRoot(p, ACTION.tagWrite);
    if (update.kind !== 'delete') onRoot(p, ACTION.createRelease);
    if (update.kind === 'force') onRoot(p, ACTION.forcePushTag);
    return;
  }
  const resource = branchRefOf(target, ref.name);
  const fields = createdBranchFields(
    ref,
    scope.branches.find((r) => r.ref === resource),
  );
  onBranch(p, target, ref.name, ACTION.gitPush, fields);
  // Deleting `main` is a write on `main`.
  onBranch(p, target, ref.name, writeActionOn(scope, resource), fields);
  if (update.kind === 'delete') {
    onBranch(p, target, ref.name, ACTION.branchDelete);
    return;
  }
  if (update.kind === 'create') onRoot(p, ACTION.branchCreate);
  if (update.kind === 'force') onBranch(p, target, ref.name, ACTION.forcePush);
  if (update.workflow_files.length > 0 || update.files.some((path) => isWorkflowPath(path))) {
    onBranch(p, target, ref.name, ACTION.workflowWriteViaFile, fields);
  }
}

/**
 * The parts of a call whose identifiers `readGithubCall` has checked; `repository` is the
 * account's, the root a search is judged on; `scope.branches` tells a protected branch from
 * another (`isProtectedBranch`).
 */
export function partsOfCall(
  call: GithubCall,
  repository: RepoTarget | null,
  scope: Pick<GithubScope, 'branches'>,
): PartsOutcome {
  if (!('target' in call)) {
    // GitHub's global search reaches beyond the repository: a root action of its own.
    if (repository === null) return { declined: `${call.tool}: no repository to answer for` };
    return {
      parts: [{ type: REPOSITORY_TYPE, resource: repository.ref, action: ACTION.searchGlobal }],
    };
  }
  const target = call.target;
  const p: Parts = { root: target.ref, out: [] };
  // No git name holds `:` (git check-ref-format): a head `owner:branch` is a fork's branch,
  // which no branch of this repository is.
  const notHere = [call.tool === TOOL.createPullRequest ? call.head : undefined].find((name) =>
    name?.includes(':'),
  );
  if (notHere !== undefined) {
    return {
      declined: `the head '${notHere}' names a branch of a fork (owner:branch), by no single name of a branch of ${target.ref}: open the pull request from a branch of the repository`,
    };
  }
  const branch = (name: string, action: string) => onBranch(p, target, name, action);
  switch (call.tool) {
    // ── Reads on the repository ────────────────────────────────────────────
    case TOOL.listBranches:
    case TOOL.getCommit:
    case TOOL.listTags:
      onRoot(p, ACTION.readRepository);
      break;
    case TOOL.listCommits:
    case TOOL.getFileContents:
      // A read on a branch is on that branch; a commit named by its full id is repository-wide.
      if ('branch' in call.at) branch(call.at.branch, ACTION.readCode);
      else onRoot(p, ACTION.readRepository);
      break;
    case TOOL.listPullRequests:
    case TOOL.getPullRequest:
    case TOOL.listIssues:
    case TOOL.getIssue:
    case TOOL.getIssueComments:
    case TOOL.getPullRequestReviews:
    case TOOL.getPullRequestComments:
    case TOOL.getPullRequestFiles:
    case TOOL.listReleases:
    case TOOL.getReleaseByTag:
    case TOOL.getLatestRelease:
    case TOOL.listWorkflows:
    case TOOL.listWorkflowRuns:
    case TOOL.getWorkflowRun:
    case TOOL.listWorkflowJobs:
    case TOOL.getJobLogs:
    case TOOL.listDeployments:
    case TOOL.listDeploymentStatuses:
    case TOOL.listEnvironments:
    case TOOL.listPendingDeployments:
    case TOOL.listSecrets:
    case TOOL.listVariables:
    case TOOL.getVariable:
    case TOOL.listCommitStatuses:
      onRoot(p, ACTION.readMeta);
      break;

    // ── CI acts and what a run produced: on the run's branch (§7.2bis) ─────
    case TOOL.runWorkflow:
      branch(call.branch, ACTION.workflowStart);
      break;
    case TOOL.rerunWorkflowRun:
    case TOOL.rerunFailedJobs:
      branch(call.branch, ACTION.workflowRerun);
      break;
    case TOOL.cancelWorkflowRun:
      branch(call.branch, ACTION.workflowCancel);
      break;
    case TOOL.listRunArtifacts:
    case TOOL.readArtifact:
      branch(call.branch, ACTION.readCode);
      break;
    case TOOL.deleteArtifact:
      branch(call.branch, ACTION.artifactDelete);
      break;
    case TOOL.reviewPendingDeployments:
      branch(call.branch, ACTION.deploymentReview);
      break;

    // ── Secrets and variables: repository-wide ─────────────────────────────
    case TOOL.setSecret:
      onRoot(p, ACTION.secretWrite);
      break;
    case TOOL.deleteSecret:
      onRoot(p, ACTION.secretDelete);
      break;
    case TOOL.setVariable:
      onRoot(p, ACTION.variableWrite);
      break;
    case TOOL.deleteVariable:
      onRoot(p, ACTION.variableDelete);
      break;

    // ── Branches and files ─────────────────────────────────────────────────
    case TOOL.getBranchProtection:
      branch(call.branch, ACTION.readCode);
      break;
    case TOOL.updateBranchProtection:
      branch(call.branch, ACTION.branchProtectionWrite);
      break;
    case TOOL.createBranch:
      // Creation lives on the parent: the new branch does not exist yet; the branch it copies is
      // read (risk model §2.1).
      onRoot(p, ACTION.branchCreate);
      branch(call.fromBranch, ACTION.readCode);
      return {
        parts: p.out,
        creates: { type: BRANCH_TYPE, parent: target.ref, name: call.branch },
      };
    case TOOL.createOrUpdateFile:
    case TOOL.deleteFile:
      fileWriteParts(p, scope, target, call.branch, [call.path]);
      break;
    case TOOL.pushFiles:
      fileWriteParts(
        p,
        scope,
        target,
        call.branch,
        call.files.map((f) => f.path),
      );
      if (call.files.length > 1) branch(call.branch, ACTION.bulkFileWrite);
      break;
    case TOOL.mergePullRequest:
      // A merge writes on its base branch and copies its head there: the head is read
      // (risk model §2.1).
      branch(call.base, writeActionOn(scope, branchRefOf(target, call.base)));
      branch(call.head, ACTION.readCode);
      break;

    // ── Pull requests, issues, comments, labels ────────────────────────────
    case TOOL.createPullRequest:
      onRoot(p, ACTION.prWrite);
      branch(call.head, ACTION.createPr);
      branch(call.base, ACTION.createPr);
      break;
    case TOOL.updatePullRequest:
      onRoot(p, ACTION.prWrite);
      // A new base is a proposal to that branch, as when the pull request was opened.
      if (call.base !== undefined) branch(call.base, ACTION.createPr);
      break;
    case TOOL.addIssueComment:
    case TOOL.replyToPullRequestComment:
      onRoot(p, ACTION.commentWrite);
      break;
    case TOOL.addLabels:
      onRoot(p, ACTION.labelWrite);
      break;
    case TOOL.updateIssue:
      onRoot(p, ACTION.issueWrite);
      break;

    // ── Releases: root actions (§7.4) ──────────────────────────────────────
    case TOOL.createRelease:
      // A release copies the branch it is cut from: that branch is read (risk model §2.1).
      onRoot(p, ACTION.createRelease);
      branch(call.from.branch, ACTION.readCode);
      break;
    case TOOL.deleteRelease:
      onRoot(p, ACTION.deleteRelease);
      break;
    case TOOL.updateRelease:
      if (edits(call.changes)) onRoot(p, ACTION.releaseEdit);
      if (publishes(call.changes)) onRoot(p, ACTION.releasePublish);
      break;
    case TOOL.uploadReleaseAsset:
      onRoot(p, ACTION.releaseAssetUpload);
      break;
    case TOOL.deleteReleaseAsset:
      onRoot(p, ACTION.releaseAssetDelete);
      break;
  }
  return { parts: dedup(p.out) };
}

/**
 * A write on the branch (`protected-branch-write` on a protected one), plus the workflow action
 * once a path is a workflow YAML.
 */
function fileWriteParts(
  p: Parts,
  scope: Pick<GithubScope, 'branches'>,
  target: RepoTarget,
  branch: string,
  paths: readonly string[],
): void {
  onBranch(p, target, branch, writeActionOn(scope, branchRefOf(target, branch)));
  if (paths.some((path) => isWorkflowPath(path))) {
    onBranch(p, target, branch, ACTION.workflowWriteViaFile);
  }
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const githubToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listBranches]: [ACTION.readRepository],
  [TOOL.getCommit]: [ACTION.readRepository],
  [TOOL.listTags]: [ACTION.readRepository],
  [TOOL.listCommits]: [ACTION.readCode, ACTION.readRepository],
  [TOOL.getFileContents]: [ACTION.readCode, ACTION.readRepository],
  ...Object.fromEntries(
    [
      TOOL.listPullRequests,
      TOOL.getPullRequest,
      TOOL.listIssues,
      TOOL.getIssue,
      TOOL.getIssueComments,
      TOOL.getPullRequestReviews,
      TOOL.getPullRequestComments,
      TOOL.getPullRequestFiles,
      TOOL.listReleases,
      TOOL.getReleaseByTag,
      TOOL.getLatestRelease,
      TOOL.listWorkflows,
      TOOL.listWorkflowRuns,
      TOOL.getWorkflowRun,
      TOOL.listWorkflowJobs,
      TOOL.getJobLogs,
      TOOL.listDeployments,
      TOOL.listDeploymentStatuses,
      TOOL.listEnvironments,
      TOOL.listPendingDeployments,
      TOOL.listSecrets,
      TOOL.listVariables,
      TOOL.getVariable,
      TOOL.listCommitStatuses,
    ].map((tool) => [tool, [ACTION.readMeta]]),
  ),
  [TOOL.searchCode]: [ACTION.searchGlobal],
  [TOOL.searchIssues]: [ACTION.searchGlobal],
  [TOOL.runWorkflow]: [ACTION.workflowStart],
  [TOOL.rerunWorkflowRun]: [ACTION.workflowRerun],
  [TOOL.rerunFailedJobs]: [ACTION.workflowRerun],
  [TOOL.cancelWorkflowRun]: [ACTION.workflowCancel],
  [TOOL.listRunArtifacts]: [ACTION.readCode],
  [TOOL.readArtifact]: [ACTION.readCode],
  [TOOL.deleteArtifact]: [ACTION.artifactDelete],
  [TOOL.reviewPendingDeployments]: [ACTION.deploymentReview],
  [TOOL.setSecret]: [ACTION.secretWrite],
  [TOOL.deleteSecret]: [ACTION.secretDelete],
  [TOOL.setVariable]: [ACTION.variableWrite],
  [TOOL.deleteVariable]: [ACTION.variableDelete],
  [TOOL.getBranchProtection]: [ACTION.readCode],
  [TOOL.updateBranchProtection]: [ACTION.branchProtectionWrite],
  [TOOL.createBranch]: [ACTION.branchCreate, ACTION.readCode],
  [TOOL.createOrUpdateFile]: [
    ACTION.branchWrite,
    ACTION.protectedBranchWrite,
    ACTION.workflowWriteViaFile,
  ],
  [TOOL.deleteFile]: [ACTION.branchWrite, ACTION.protectedBranchWrite, ACTION.workflowWriteViaFile],
  [TOOL.pushFiles]: [
    ACTION.branchWrite,
    ACTION.protectedBranchWrite,
    ACTION.workflowWriteViaFile,
    ACTION.bulkFileWrite,
  ],
  [TOOL.mergePullRequest]: [ACTION.branchWrite, ACTION.protectedBranchWrite, ACTION.readCode],
  [TOOL.createPullRequest]: [ACTION.prWrite, ACTION.createPr],
  [TOOL.updatePullRequest]: [ACTION.prWrite, ACTION.createPr],
  [TOOL.addIssueComment]: [ACTION.commentWrite],
  [TOOL.replyToPullRequestComment]: [ACTION.commentWrite],
  [TOOL.addLabels]: [ACTION.labelWrite],
  [TOOL.updateIssue]: [ACTION.issueWrite],
  [TOOL.createRelease]: [ACTION.createRelease, ACTION.readCode],
  [TOOL.deleteRelease]: [ACTION.deleteRelease],
  [TOOL.updateRelease]: [ACTION.releaseEdit, ACTION.releasePublish],
  [TOOL.uploadReleaseAsset]: [ACTION.releaseAssetUpload],
  [TOOL.deleteReleaseAsset]: [ACTION.releaseAssetDelete],
  [TOOL.gitFetch]: [ACTION.readRepository],
  [TOOL.gitPush]: [
    ACTION.gitPush,
    ACTION.branchWrite,
    ACTION.protectedBranchWrite,
    ACTION.branchDelete,
    ACTION.branchCreate,
    ACTION.forcePush,
    ACTION.workflowWriteViaFile,
    ACTION.gitPushTag,
    ACTION.tagWrite,
    ACTION.createRelease,
    ACTION.forcePushTag,
    ACTION.readCode,
  ],
};
