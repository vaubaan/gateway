/**
 * The CI acts of the `github` service sent to GitHub : start a workflow,
 * re-run a run or its failed jobs, cancel a run (`ci-act.ts` reads them).
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis, §7.3 (a resource placed by
 *        a filter : proven before anything leaves).
 *
 * A re-run or a cancel was classified on the branch its caller declared. The
 * run is read first, and the act declined unless the run is on that branch of
 * this repository :
 *   - a run of a fork's branch (`head_repository` another repository) names no
 *     branch of this one ;
 *   - a run with no `head_branch`, or one outside the branch grammar, names
 *     none either ;
 *   - another branch than the declared one : the caller is told which, and
 *     calls again on it (the host then checks that branch) ;
 *   - a tag carrying the same name : GitHub gives a tag's run its tag as
 *     `head_branch`, so the run may be the tag's, which no mission holds as a
 *     branch.
 * The read and the act are two requests, not atomic : a run cannot change
 * branch in between, a tag can be pushed (the trap is in the handbook).
 *
 * GitHub's own refusal of an act (a run still in progress re-run, a finished
 * run cancelled, a workflow without `workflow_dispatch`) is declined with its
 * words, never read as a rejected key. A refusal for a permission the token
 * lacks goes on to the executor, which names the permission to add.
 */

import { ExecutorRefusal, UpstreamProtocolError, isRecord } from '@vaubaan/plugin-sdk';

import { branchName } from './call.ts';
import { startRefOf, type CiActCall } from './ci-act.ts';
import { TOOL } from './identity.ts';
import type { OctokitLike } from './octokit-dispatch.ts';
import { isMissingPermissionRefusal } from './permissions.ts';

/** What the agent reads back after an act GitHub answers with no body. */
export interface CiActDone {
  readonly done: 'started' | 'rerun' | 'rerun-failed-jobs' | 'cancel-requested';
  readonly branch: string;
  readonly workflow_id?: string | number;
  readonly run_id?: number;
  readonly next: string;
}

export async function dispatchCiAct(octokit: OctokitLike, call: CiActCall): Promise<CiActDone> {
  const repo = { owner: call.target.owner, repo: call.target.repo } as const;
  try {
    switch (call.tool) {
      case TOOL.runWorkflow: {
        await octokit.rest.actions.createWorkflowDispatch({
          ...repo,
          workflow_id: call.workflowId,
          ref: startRefOf(call.branch),
          ...(call.inputs === undefined ? {} : { inputs: call.inputs }),
        });
        return {
          done: 'started',
          branch: call.branch,
          workflow_id: call.workflowId,
          next: `GitHub answers no run id: list_workflow_runs with workflow_id '${call.workflowId}', branch '${call.branch}' and event 'workflow_dispatch' shows the run once it is queued.`,
        };
      }
      case TOOL.rerunWorkflowRun:
      case TOOL.rerunFailedJobs: {
        await assertRunOnDeclaredBranch(octokit, call);
        const body = {
          ...repo,
          run_id: call.runId,
          ...(call.debugLogging === undefined ? {} : { enable_debug_logging: call.debugLogging }),
        };
        if (call.tool === TOOL.rerunWorkflowRun) await octokit.rest.actions.reRunWorkflow(body);
        else await octokit.rest.actions.reRunWorkflowFailedJobs(body);
        return {
          done: call.tool === TOOL.rerunWorkflowRun ? 'rerun' : 'rerun-failed-jobs',
          branch: call.branch,
          run_id: call.runId,
          next: `The run keeps its id with a new attempt: get_workflow_run ${call.runId} follows it.`,
        };
      }
      case TOOL.cancelWorkflowRun: {
        await assertRunOnDeclaredBranch(octokit, call);
        await octokit.rest.actions.cancelWorkflowRun({ ...repo, run_id: call.runId });
        return {
          done: 'cancel-requested',
          branch: call.branch,
          run_id: call.runId,
          next: `GitHub stops the run's jobs in the background: get_workflow_run ${call.runId} reads 'cancelled' once they stopped.`,
        };
      }
    }
  } catch (e: unknown) {
    throw asDeclinedByGithub(e, call.tool);
  }
}

/** Statuses by which GitHub declines an act it will not do, the key being fine. */
const DECLINED_STATUSES: ReadonlySet<number> = new Set([403, 409, 422]);

/** Longest part of GitHub's message a declined act quotes. */
const MAX_QUOTED_GITHUB_MESSAGE = 200;

/**
 * GitHub's refusal of the act itself (403 "cannot be rerun", 409 "cannot cancel a
 * workflow run that is completed", 422 "Workflow does not have 'workflow_dispatch'
 * trigger") as a declined call quoting it ; anything else, a missing permission
 * included, as it is.
 */
function asDeclinedByGithub(e: unknown, tool: string): unknown {
  if (!isRecord(e) || typeof e.status !== 'number' || !DECLINED_STATUSES.has(e.status)) return e;
  const message = e instanceof Error ? e.message : '';
  if (isMissingPermissionRefusal(e.status, message)) return e;
  const said = (message.split('\n')[0] ?? '').slice(0, MAX_QUOTED_GITHUB_MESSAGE);
  return new ExecutorRefusal(`${tool}: GitHub declined it (${e.status}: “${said}”); nothing done.`);
}

/** The run a re-run or a cancel names, read to place it on a branch. */
async function assertRunOnDeclaredBranch(
  octokit: OctokitLike,
  call: Extract<CiActCall, { runId: number }>,
): Promise<void> {
  const { runId, branch: declared } = call;
  const repo = { owner: call.target.owner, repo: call.target.repo } as const;
  const { data } = await octokit.rest.actions.getWorkflowRun({ ...repo, run_id: runId });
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
  const actual = branchName(run.head_branch);
  if (actual === null) {
    throw new ExecutorRefusal(
      `${call.tool}: run ${runId} names no branch GitHub's answer can be read as; nothing done.`,
    );
  }
  if (actual !== declared) {
    throw new ExecutorRefusal(
      `${call.tool}: run ${runId} is on the branch '${actual}', not the declared branch '${declared}'; nothing done. Call again with branch '${actual}'.`,
    );
  }
  if (await tagExists(octokit, repo, actual)) {
    throw new ExecutorRefusal(
      `${call.tool}: '${actual}' is a tag of ${call.target.ref} as well as a branch, and GitHub names a tag's run by its tag: the gateway cannot tell whether run ${runId} is on the branch; nothing done.`,
    );
  }
}

const HTTP_NOT_FOUND = 404;

/** Whether the repository has a tag named `name` (`GET /git/ref/tags/<name>`, an exact match). */
async function tagExists(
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
