/**
 * The CI acts of the `github` service sent to GitHub : start a workflow,
 * re-run a run or its failed jobs, cancel a run (`ci-act.ts` reads them).
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis, §7.3 (a resource placed by
 *        a filter : proven before anything leaves).
 *
 * A re-run or a cancel was classified on the branch its caller declared. The
 * run is read first, and the act declined unless the run is on that branch of
 * this repository (`run-branch.ts`).
 *
 * GitHub's own refusal of an act (a run still in progress re-run, a finished
 * run cancelled, a workflow without `workflow_dispatch`) is declined with its
 * words, never read as a rejected key. A refusal for a permission the token
 * lacks goes on to the executor, which names the permission to add.
 */

import { ExecutorRefusal, isRecord } from '@vaubaan/plugin-sdk';

import { startRefOf, type CiActCall } from './ci-act.ts';
import { TOOL } from './identity.ts';
import type { OctokitLike } from './octokit-dispatch.ts';
import { isMissingPermissionRefusal } from './permissions.ts';
import { assertRunOnDeclaredBranch } from './run-branch.ts';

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
export function asDeclinedByGithub(e: unknown, tool: string): unknown {
  if (!isRecord(e) || typeof e.status !== 'number' || !DECLINED_STATUSES.has(e.status)) return e;
  const message = e instanceof Error ? e.message : '';
  if (isMissingPermissionRefusal(e.status, message)) return e;
  const said = (message.split('\n')[0] ?? '').slice(0, MAX_QUOTED_GITHUB_MESSAGE);
  return new ExecutorRefusal(`${tool}: GitHub declined it (${e.status}: “${said}”); nothing done.`);
}
