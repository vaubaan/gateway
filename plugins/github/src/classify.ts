/**
 * Classifier of the `github` service : `(tool, args, resources) → slices`.
 *
 * Spec : docs/spec/gateway-risk-model.md §3, §7 ; docs/spec/vaubaan-gateway.md §10
 *        ("a classification error is a security hole").
 * Handbook : docs/handbook/services/github.md.
 *
 * Pure : no IO, no credential, no `Date`. A call returns one OR MORE slices
 * (multi-slice tools : `create_pull_request`,
 * `update_pull_request` with a new base,
 * `create_release`, `push_files`, `add_labels` — one per label —, file
 * writes under `.github/workflows/`).
 * A call the plugin cannot place on the data model is `denied`, never
 * mapped to a broad slice.
 *
 * The repository is named explicitly by `owner` + `repo` and must be one of
 * the mission's GitHub resources ; the gateway checks the same thing before
 * calling (`label-not-in-mission`), the classifier repeats it so a slice
 * never names a repository outside the mission.
 *
 * The arguments are read once, by `readGithubCall` (`call.ts`) : every
 * identifier is checked by its grammar there, and the slices below are built
 * from the same `GithubCall` the dispatcher sends (`octokit-dispatch.ts`).
 * What selects a risk class is therefore either sent to GitHub as it was
 * classified or verified against GitHub : file paths must be canonical and
 * branches must be branch names (refused otherwise, so the
 * `.github/workflows/` and protected-branch patterns cannot be dodged by
 * another spelling), and the declared base of `merge_pull_request` is
 * compared with the pull request's real base before the merge.
 *
 * Levels (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root) : a slice naming a
 * branch (`branch[B]`, `propose-to[B]`) is decided on that branch's label ; any other is at
 * root, the whole repository. A merge names only its base branch (`merge-into`), never its
 * pull request ; the branch list and a clone have their own leaves (`branch-list`, `git-clone`),
 * since `branch[**]` would absorb the list form `branch.R`.
 *
 * Virtual slice leaves (verbs derived from the data model, see `data-model.ts`) :
 *   - `branch[X].merge-into.W`        — `merge_pull_request`, on its base branch
 *   - `branch[X].protection.R|W`      — `get_branch_protection`, `update_branch_protection`
 *   - `branch-list.R`, `git-clone.R`  — `list_branches` ; a git clone or fetch
 *   - `branch[X].propose-to[Y].W`     — secondary slice of `create_pull_request` ;
 *     it names both branches, Y read as a branch by the host (`paths.ts`)
 *   - `branch[X].workflow-via-file.W` — secondary slice when a file write
 *     targets `.github/workflows/*.yml`
 *   - `branch[X].files-bulk.W`        — secondary slice of `push_files`,
 *     distinguishing a multi-file commit from a single-file write
 *   - `branch[X].workflow-dispatch[W].W` — `run_workflow` : workflow W started
 *     on branch X (risk model §7.2bis)
 *   - `branch[X].run-rerun[N].W`      — `rerun_workflow_run`, `rerun_failed_jobs`
 *   - `branch[X].run-cancel[N].W`     — `cancel_workflow_run` ; X is the branch
 *     the caller declares, the run's, checked by the dispatcher before acting
 *   - `branch[X].run-artifacts[N].R`  — `list_run_artifacts` : the artifacts of
 *     run N, on its branch X
 *   - `branch[X].artifact[A].R`       — `read_artifact` : the files of artifact A
 *   - `branch[X].artifact-delete[A].W` — `delete_artifact` ; X is the branch
 *     the caller declares, the run's, checked by the dispatcher before answering
 *   - `branch[X].environment-review[E].W` — `review_pending_deployments` : the
 *     review of a run on branch X waiting on environment E (GitHub's word, not
 *     a label) ; X is declared, checked against the run before posting
 *   - `secret[S].set.W`, `secret[S].delete.W`, `variable[V].set.W`,
 *     `variable[V].delete.W` — the repository's secrets and variables, one
 *     verb leaf per act ; a secret's value is never a segment
 *   - `release[N].edit.W`, `release[N].publish.W`, `release[N].asset-upload[F].W`,
 *     `release[N].asset-delete[A].W` — the acts on one release ; where it was
 *     cut is no segment, checked by the reader and against the release (§7.4)
 *
 * "List all <entity>" reads emit the entity name without an identifier
 * (`repo[X].branch.R`) and the catalog's terminal `[**]` absorbs the missing
 * segment. An identifier the slice grammar cannot carry — a branch
 * `feature/ü`, a file `my notes.md` or `a*.ts`, a fork head `owner:branch` —
 * is written as "any" (`[*]`, `identOrAny`), never repaired into another
 * name ; so is a parent the arguments do not name (the workflow of a run,
 * the run of a job).
 */

import {
  isSliceIdent,
  parseSlice,
  type ClassifyAccount,
  type ClassifyOutcome,
  type Resource,
  type Slice,
} from '@vaubaan/plugin-sdk';

import { isWorkflowPath, readGithubCall, repoFullName, type GithubCall } from './call.ts';
import { GITHUB_REPOSITORY_FIELD } from './credential.ts';
import { isGitTool, readGitCall, type GitCall, type GitTargetUpdate } from './git-call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { edits, publishes } from './release-call.ts';
import { githubScopeOf, repositoryOfBranches } from './scope.ts';

export { isWorkflowPath } from './call.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Public entry point
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Entry point : `resources` are the branches shown (the mission's on this account), the
 * account's repository is its form field (read off the branches when no account is
 * given : the samples, the site).
 */
export function classifyGithub(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: ClassifyAccount,
): ClassifyOutcome {
  const repository =
    account === undefined
      ? repositoryOfBranches(resources)
      : repoFullName(account.fields[GITHUB_REPOSITORY_FIELD]);
  const scope = githubScopeOf(repository, resources);
  if (isGitTool(tool)) {
    const git = readGitCall(tool, args, scope);
    if ('denied' in git) return { denied: git.denied };
    return { slices: gitSlicesOf(git) };
  }
  const call = readGithubCall(tool, args, scope);
  if ('denied' in call) return { denied: call.denied };
  return { slices: slicesOf(call) };
}

/**
 * The slices of a git fetch or push (spec §4.1 ter ; catalog v6).
 *
 *   fetch                    repo[R].git-clone.R                       (read-repository)
 *   push, every ref          <ref>.push.W                              (git-push, git-push-tag)
 *   push to a branch         branch[B].W                               (feature-branch-write,
 *                                                                       merge-protected or the fallback)
 *   push of a tag            tag[T].W                                  (tag-write, create-release)
 *   not a fast-forward       <ref>.force.W                             (force-push, force-push-tag)
 *   a deletion               <ref>.delete.W                            (branch-delete, tag-write)
 *   CI workflow files        branch[B].workflow-via-file.W             (workflow-write-via-file)
 *
 * A deleted branch also touches `branch[B].W` : deleting `main` is a write on
 * `main`. The workflow marker is set from the review's `workflow_files` and,
 * as a second reading, from the files themselves, on a branch only : a tag pushed
 * with workflow changes is a tag push, decided at root by `git-push-tag` and
 * `tag-write` (SDK 5.0).
 */
export function gitSlicesOf(call: GitCall): Slice[] {
  const repo = `${SERVICE_ID}.repo[${call.target.ref}]`;
  if (call.tool === TOOL.gitFetch) {
    return [build(`${repo}.git-clone.R`)];
  }
  return dedup(call.updates.flatMap((u) => gitUpdateSlices(repo, u)));
}

function gitUpdateSlices(repo: string, target: GitTargetUpdate): Slice[] {
  const { update } = target;
  const ref = `${repo}.${target.refKind}[${identOrAny(target.name)}]`;
  const out = [build(`${ref}.push.W`)];
  if (update.kind === 'delete') {
    if (target.refKind === 'branch') out.push(build(`${ref}.W`));
    out.push(build(`${ref}.delete.W`));
    return out;
  }
  out.push(build(`${ref}.W`));
  if (update.kind === 'force') out.push(build(`${ref}.force.W`));
  if (target.refKind !== 'branch') return out;
  const workflow =
    update.workflow_files.length > 0 || update.files.some((path) => isWorkflowPath(path));
  if (workflow) out.push(build(`${ref}.workflow-via-file.W`));
  return out;
}

/** The slices of a call whose identifiers `readGithubCall` has checked. */
export function slicesOf(call: GithubCall): Slice[] {
  switch (call.tool) {
    // ── The search plane : GitHub's global search, beyond the repositories ──
    case TOOL.searchCode:
      return [build(`${SERVICE_ID}.search.code.R`)];
    case TOOL.searchIssues:
      return [build(`${SERVICE_ID}.search.issues.R`)];

    default:
      return repoSlices(call);
  }
}

function repoSlices(call: Extract<GithubCall, { target: unknown }>): Slice[] {
  const repo = `${SERVICE_ID}.repo[${call.target.ref}]`;
  switch (call.tool) {
    // ── Reads — code / branch / commit / file / tag ────────────────────────
    // Its own leaf : `branch.R` would be absorbed by `branch[**].R`, a branch's read.
    case TOOL.listBranches:
      return [build(`${repo}.branch-list.R`)];
    // A branch read is on its branch, which the mission must hold ; a commit named by its
    // full SHA is read like `get_commit`, on the repository.
    case TOOL.listCommits:
      return [
        build(
          'branch' in call.at
            ? `${repo}.branch[${identOrAny(call.at.branch)}].commit.R`
            : `${repo}.commit[${identOrAny(call.at.commit)}].R`,
        ),
      ];
    case TOOL.getFileContents:
      return [
        build(
          'branch' in call.at
            ? `${repo}.branch[${identOrAny(call.at.branch)}].file[${identOrAny(call.path)}].R`
            : `${repo}.commit[${identOrAny(call.at.commit)}].R`,
        ),
      ];
    case TOOL.getCommit:
      return [build(`${repo}.commit[${identOrAny(call.sha)}].R`)];
    case TOOL.listTags:
      return [build(`${repo}.tag.R`)];

    // ── Reads — meta (PRs, issues, comments, releases, workflows, rules) ───
    case TOOL.listPullRequests:
      return [build(`${repo}.pull_request.R`)];
    case TOOL.getPullRequest:
      return [build(`${repo}.pull_request[${call.pullNumber}].R`)];
    case TOOL.listIssues:
      return [build(`${repo}.issue.R`)];
    case TOOL.getIssue:
      return [build(`${repo}.issue[${call.issueNumber}].R`)];
    // A pull request's conversation is its issue's comments : one number space.
    case TOOL.getIssueComments:
      return [build(`${repo}.issue[${call.issueNumber}].comment.R`)];
    case TOOL.getPullRequestReviews:
      return [build(`${repo}.pull_request[${call.pullNumber}].review.R`)];
    case TOOL.getPullRequestComments:
      return [build(`${repo}.pull_request[${call.pullNumber}].review-comment.R`)];
    // The changed files are the pull request's diff : a read of the pull request.
    case TOOL.getPullRequestFiles:
      return [build(`${repo}.pull_request[${call.pullNumber}].R`)];
    case TOOL.listReleases:
      return [build(`${repo}.release.R`)];
    case TOOL.listWorkflows:
      return [build(`${repo}.workflow.R`)];
    case TOOL.listWorkflowRuns: {
      const tail =
        call.workflowId !== undefined
          ? `workflow[${identOrAny(String(call.workflowId))}].workflow-run.R`
          : 'workflow-run.R';
      return [build(`${repo}.${tail}`)];
    }
    // A run is named by its id alone : its workflow is "any". A job likewise : its run too.
    case TOOL.getWorkflowRun:
      return [build(`${repo}.workflow[${ANY}].workflow-run[${call.runId}].R`)];
    case TOOL.listWorkflowJobs:
      return [build(`${repo}.workflow[${ANY}].workflow-run[${call.runId}].job.R`)];
    case TOOL.getJobLogs:
      return [build(`${repo}.workflow[${ANY}].workflow-run[${ANY}].job[${call.jobId}].log.R`)];

    // ── CI acts — on the branch they run on, which the mission must hold ───
    case TOOL.runWorkflow:
      return [
        build(
          `${repo}.branch[${identOrAny(call.branch)}].workflow-dispatch[${identOrAny(String(call.workflowId))}].W`,
        ),
      ];
    case TOOL.rerunWorkflowRun:
    case TOOL.rerunFailedJobs:
      return [build(`${repo}.branch[${identOrAny(call.branch)}].run-rerun[${call.runId}].W`)];
    case TOOL.cancelWorkflowRun:
      return [build(`${repo}.branch[${identOrAny(call.branch)}].run-cancel[${call.runId}].W`)];

    // ── What a run produced — on the run's branch, which the mission must hold ─
    case TOOL.listRunArtifacts:
      return [build(`${repo}.branch[${identOrAny(call.branch)}].run-artifacts[${call.runId}].R`)];
    case TOOL.readArtifact:
      return [build(`${repo}.branch[${identOrAny(call.branch)}].artifact[${call.artifactId}].R`)];
    case TOOL.deleteArtifact:
      return [
        build(`${repo}.branch[${identOrAny(call.branch)}].artifact-delete[${call.artifactId}].W`),
      ];

    // ── Deployments and environments — repository-wide reads (§7.4) ────────
    // A `ref` or `environment` filter of the listing narrows it ; it is no segment.
    case TOOL.listDeployments:
      return [build(`${repo}.deployment.R`)];
    case TOOL.listDeploymentStatuses:
      return [build(`${repo}.deployment[${call.deploymentId}].deployment-status.R`)];
    case TOOL.listEnvironments:
      return [build(`${repo}.environment.R`)];
    case TOOL.listPendingDeployments:
      return [build(`${repo}.workflow[${ANY}].workflow-run[${call.runId}].pending-deployment.R`)];
    // The review acts on one run : on its branch, which the mission must hold.
    case TOOL.reviewPendingDeployments:
      return [
        build(
          `${repo}.branch[${identOrAny(call.branch)}].environment-review[${identOrAny(call.environment)}].W`,
        ),
      ];

    // ── Secrets and variables — repository-wide (§7.4) ─────────────────────
    // A name is a segment ; a value never is. Each write its own verb leaf :
    // `secret[S].W` would span `secret[S].delete.W` too.
    case TOOL.listSecrets:
      return [build(`${repo}.secret.R`)];
    case TOOL.setSecret:
      return [build(`${repo}.secret[${identOrAny(call.name)}].set.W`)];
    case TOOL.deleteSecret:
      return [build(`${repo}.secret[${identOrAny(call.name)}].delete.W`)];
    case TOOL.listVariables:
      return [build(`${repo}.variable.R`)];
    case TOOL.getVariable:
      return [build(`${repo}.variable[${identOrAny(call.name)}].R`)];
    case TOOL.setVariable:
      return [build(`${repo}.variable[${identOrAny(call.name)}].set.W`)];
    case TOOL.deleteVariable:
      return [build(`${repo}.variable[${identOrAny(call.name)}].delete.W`)];

    // Statuses sit under the repository, never under `commit[…]` : `read-code`
    // spans the subtree of a commit, and they are metadata.
    case TOOL.listCommitStatuses:
      return [build(`${repo}.commit-status[${identOrAny(call.ref)}].R`)];
    // On the branch it protects : decided on that branch's label.
    case TOOL.getBranchProtection:
      return [build(`${repo}.branch[${identOrAny(call.branch)}].protection.R`)];

    // ── Writes — branches / files / commits ────────────────────────────────
    case TOOL.createBranch:
      return [build(`${repo}.branch[${identOrAny(call.branch)}].W`)];
    case TOOL.createOrUpdateFile:
    case TOOL.deleteFile:
      return fileWriteSlices(repo, call.branch, [call.path]);
    case TOOL.pushFiles: {
      const out = fileWriteSlices(
        repo,
        call.branch,
        call.files.map((f) => f.path),
      );
      if (call.files.length > 1) {
        out.push(build(`${repo}.branch[${identOrAny(call.branch)}].files-bulk.W`));
      }
      return dedup(out);
    }

    // ── Writes — PRs / issues / comments / labels ──────────────────────────
    case TOOL.createPullRequest:
      return [
        build(`${repo}.pull_request.W`),
        build(`${repo}.branch[${identOrAny(call.head)}].propose-to[${identOrAny(call.base)}].W`),
      ];
    case TOOL.updatePullRequest:
      // An edit of the pull request, its draft state included. A new base is a
      // proposal to that branch, as `create_pull_request` : the head is not in
      // the arguments, so it is "any".
      return call.base === undefined
        ? [build(`${repo}.pull_request[${call.pullNumber}].W`)]
        : [
            build(`${repo}.pull_request[${call.pullNumber}].W`),
            build(`${repo}.branch[${ANY}].propose-to[${identOrAny(call.base)}].W`),
          ];
    // On the base branch alone : a slice beneath `pull_request[N]` would touch `pr-write`
    // (`pull_request[**].W`), so a merge is decided by the base branch's label only.
    case TOOL.mergePullRequest:
      return [build(`${repo}.branch[${identOrAny(call.base)}].merge-into.W`)];
    case TOOL.addIssueComment:
      // Trailing `comment` name — no leaf id (unknown before posting).
      return [build(`${repo}.issue[${call.issueNumber}].comment.W`)];
    case TOOL.replyToPullRequestComment:
      // A comment on the pull request's number, as `add_issue_comment` : any
      // write slice beneath `pull_request[N]` would also touch `pr-write`
      // (its pattern `pull_request[**].W` spans the subtree).
      return [build(`${repo}.issue[${call.pullNumber}].comment.W`)];
    case TOOL.addLabels:
      // One slice per label, named : a mission can be narrowed to `label[e2e]`.
      return dedup(
        call.labels.map((name) =>
          build(`${repo}.issue[${call.issueNumber}].label[${identOrAny(name)}].W`),
        ),
      );

    case TOOL.updateIssue:
      // Its own verb leaf : `issue[N].W` would also match the comments and
      // labels beneath the issue (a pattern's trailing `.W` spans the subtree).
      return [build(`${repo}.issue[${call.issueNumber}].edit.W`)];

    // ── Writes — releases ──────────────────────────────────────────────────
    case TOOL.createRelease:
      return [build(`${repo}.release.W`), build(`${repo}.tag[${identOrAny(call.tagName)}].W`)];
    case TOOL.deleteRelease:
      // Its own verb leaf : deleting is not the risk of publishing.
      return [build(`${repo}.release[${call.releaseId}].delete.W`)];
    // One release : read like the listing ; each act its own verb leaf, so that
    // `release[**].delete.W` (deleting the release) never spans deleting a file.
    case TOOL.getReleaseByTag:
    case TOOL.getLatestRelease:
      return [build(`${repo}.release.R`)];
    case TOOL.updateRelease: {
      const release = `${repo}.release[${call.releaseId}]`;
      const out: Slice[] = [];
      if (edits(call.changes)) out.push(build(`${release}.edit.W`));
      if (publishes(call.changes)) out.push(build(`${release}.publish.W`));
      return out;
    }
    case TOOL.uploadReleaseAsset:
      return [build(`${repo}.release[${call.releaseId}].asset-upload[${identOrAny(call.name)}].W`)];
    case TOOL.deleteReleaseAsset:
      return [build(`${repo}.release[${call.releaseId}].asset-delete[${call.assetId}].W`)];

    // ── Writes — rules ─────────────────────────────────────────────────────
    case TOOL.updateBranchProtection:
      return [build(`${repo}.branch[${identOrAny(call.branch)}].protection.W`)];
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/** One `file[<path>].W` slice per path, plus the `workflow-via-file` marker once a path is a workflow YAML. */
function fileWriteSlices(repo: string, branch: string, paths: readonly string[]): Slice[] {
  const out: Slice[] = [];
  for (const path of paths) {
    out.push(build(`${repo}.branch[${identOrAny(branch)}].file[${identOrAny(path)}].W`));
    if (isWorkflowPath(path)) {
      out.push(build(`${repo}.branch[${identOrAny(branch)}].workflow-via-file.W`));
    }
  }
  return out;
}

/** "Any identifier" in a slice string : `[*]`. */
const ANY = '*';

/**
 * A checked identifier as a slice names it : itself when the slice grammar
 * can carry it, "any" otherwise. Never repaired : `feature/ü` written
 * `feature/-` names a branch that does not exist — in the audit, in the
 * refusal the agent reads — and the catalog would decide on that other name.
 * Written as "any", it touches every risk some identifier at that place
 * could : a write to such a branch takes both the working-branch and the
 * protected-branch risk, whatever its prefix. The request carries the
 * identifier itself.
 */
function identOrAny(value: string): string {
  return isSliceIdent(value) ? value : ANY;
}

/** Parse at build time so a typo in a slice template fails close to the call site. */
function build(input: string): Slice {
  return parseSlice(input);
}

function dedup(slices: readonly Slice[]): Slice[] {
  const seen = new Set<string>();
  const out: Slice[] = [];
  for (const s of slices) {
    const key = JSON.stringify({ p: s.service, a: s.action, path: s.path });
    if (!seen.has(key)) {
      seen.add(key);
      out.push(s);
    }
  }
  return out;
}
