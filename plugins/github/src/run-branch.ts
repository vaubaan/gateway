/**
 * A run, or an artifact of a run, placed on the branch its caller declared
 * (risk model §7.3 : a resource placed by a filter is proven before anything
 * leaves ; §7.4 : a mission by branch).
 *
 * A re-run, a cancel (`ci-act-dispatch.ts`) and every artifact call
 * (`artifact-dispatch.ts`) name a run or an artifact by its id, which says
 * nothing of its branch : the caller declares the branch, the call is
 * classified on it, and GitHub's run is read here before anything else is
 * sent or returned. The call is declined unless the run is on that branch of
 * this repository :
 *   - a run of a fork's branch (another `head_repository`) names no branch of
 *     this one ;
 *   - a run with no `head_branch`, or one outside the branch grammar, names
 *     none either ;
 *   - another branch than the declared one : the caller is told which, and
 *     calls again on it (the host then checks that branch) ;
 *   - a tag carrying the same name : GitHub gives a tag's run its tag as
 *     `head_branch`, so the run may be the tag's, which no mission holds as a
 *     branch.
 * The read and the act are two requests, not atomic : a run cannot change
 * branch in between, a tag can be pushed (the trap is in the handbook).
 */

import { ExecutorRefusal, UpstreamProtocolError, isRecord } from '@vaubaan/plugin-sdk';

import { branchName, type RepoTarget } from './call.ts';
import type { OctokitLike } from './octokit-dispatch.ts';

/** What the guard needs of a call : its tool (for the sentences), repository and declared branch. */
interface Declared {
  readonly tool: string;
  readonly target: RepoTarget;
  readonly branch: string;
}

const repoOf = (call: Declared) => ({ owner: call.target.owner, repo: call.target.repo }) as const;

/** Run `runId`, read to place it on a branch ; declined unless it is on the declared one. */
export async function assertRunOnDeclaredBranch(
  octokit: OctokitLike,
  call: Declared & { readonly runId: number },
): Promise<void> {
  const { runId } = call;
  const { data } = await octokit.rest.actions.getWorkflowRun({ ...repoOf(call), run_id: runId });
  const run: unknown = data;
  if (!isRecord(run)) {
    throw new UpstreamProtocolError(`${call.tool}: could not read run ${runId}; nothing done.`);
  }
  const from = isRecord(run.head_repository) ? run.head_repository.full_name : undefined;
  if (typeof from !== 'string' || from.toLowerCase() !== call.target.ref.toLowerCase()) {
    throw new ExecutorRefusal(
      `${call.tool}: run ${runId} was made from ${typeof from === 'string' ? `the repository ${from.slice(0, 120)}` : 'a repository GitHub does not name'}, not from a branch of ${call.target.ref}: the gateway cannot place it on a branch the mission holds; nothing done.`,
    );
  }
  await assertOnDeclaredBranch(octokit, call, `run ${runId}`, run.head_branch);
}

/**
 * Artifact `artifactId`, read to place it on its run's branch (`workflow_run`) ;
 * declined unless the run is on the declared branch. Answers GitHub's artifact.
 */
export async function artifactOnDeclaredBranch(
  octokit: OctokitLike,
  call: Declared & { readonly artifactId: number },
): Promise<Record<string, unknown>> {
  const { artifactId } = call;
  const { data } = await octokit.rest.actions.getArtifact({
    ...repoOf(call),
    artifact_id: artifactId,
  });
  const artifact: unknown = data;
  if (!isRecord(artifact) || !isRecord(artifact.workflow_run)) {
    throw new UpstreamProtocolError(
      `${call.tool}: could not read the run of artifact ${artifactId}; nothing done.`,
    );
  }
  const run = artifact.workflow_run;
  // An artifact's run names repositories by id : the head one is this one unless a fork made it.
  if (typeof run.repository_id !== 'number' || run.head_repository_id !== run.repository_id) {
    throw new ExecutorRefusal(
      `${call.tool}: artifact ${artifactId} was made by a run of another repository than ${call.target.ref} (a fork's branch): the gateway cannot place it on a branch the mission holds; nothing done.`,
    );
  }
  await assertOnDeclaredBranch(octokit, call, `artifact ${artifactId}`, run.head_branch);
  return artifact;
}

/** `headBranch`, GitHub's, is the declared branch and no tag of the repository carries its name. */
async function assertOnDeclaredBranch(
  octokit: OctokitLike,
  call: Declared,
  what: string,
  headBranch: unknown,
): Promise<void> {
  const actual = branchName(headBranch);
  if (actual === null) {
    throw new ExecutorRefusal(
      `${call.tool}: ${what} names no branch GitHub's answer can be read as; nothing done.`,
    );
  }
  if (actual !== call.branch) {
    throw new ExecutorRefusal(
      `${call.tool}: ${what} is on the branch '${actual}', not the declared branch '${call.branch}'; nothing done. Call again with branch '${actual}'.`,
    );
  }
  if (await tagExists(octokit, repoOf(call), actual)) {
    throw new ExecutorRefusal(
      `${call.tool}: '${actual}' is a tag of ${call.target.ref} as well as a branch, and GitHub names a tag's run by its tag: the gateway cannot tell whether ${what} is on the branch; nothing done.`,
    );
  }
}

const HTTP_NOT_FOUND = 404;

/** Whether the repository has a tag named `name` (`GET /git/ref/tags/<name>`, an exact match). */
export async function tagExists(
  octokit: OctokitLike,
  repo: { readonly owner: string; readonly repo: string },
  name: string,
): Promise<boolean> {
  try {
    await octokit.rest.git.getRef({ ...repo, ref: `tags/${name}` });
    return true;
  } catch (e: unknown) {
    // Octokit's `RequestError` carries GitHub's status.
    if (isRecord(e) && e.status === HTTP_NOT_FOUND) return false;
    throw e;
  }
}
