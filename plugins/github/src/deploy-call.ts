/**
 * Arguments of the deployment tools of the `github` service : list the
 * repository's deployments and the statuses of one, its environments with
 * their protection rules, what a run waits on, and the review of a run
 * waiting on an environment. Read by `readGithubCall` (`call.ts`), with its
 * grammars and the same rule : what is classified is what is sent, a value
 * outside its grammar refuses the call.
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis (acting on CI : a run
 *        waiting on an environment's review), §7.4 (a mission by branch).
 *
 * "Environment" is GitHub's word for a deployment target with its protection
 * rules, as the service names it ; it is not a label of the account and
 * decides no grant. The reads cover the whole repository : they pass when the
 * mission holds a branch of it (§7.4), and a `ref` given to the deployment
 * listing is a filter of that listing, sent as given, never checked as a
 * branch — as the `branch` filter of `list_workflow_runs`. The review acts on
 * one run : its branch is declared (`branch`, the run's `head_branch`), the
 * call is classified on it, and the dispatcher reads the run before anything
 * else and declines unless it is on that branch of this repository
 * (`run-branch.ts`, §7.3).
 *
 * Pure : no IO, no credential, no `Date`.
 */

import {
  UNPRINTABLE,
  branchName,
  commentBody,
  denied,
  isGiven,
  notABranch,
  notARevision,
  optional,
  positiveInteger,
  readPage,
  revision,
  MAX_COMMENT_BODY_LENGTH,
  type PageRequest,
  type RepoTarget,
} from './call.ts';
import { TOOL } from './identity.ts';
import type { Denied } from './scope.ts';

/** Longest environment name GitHub accepts (characters). */
export const MAX_ENVIRONMENT_NAME_LENGTH = 255;

/**
 * An environment's name, as GitHub names it : 1 to 255 printable characters, no blank at
 * either end (`review/pr-12` is one : a name may hold a `/`). Matched against GitHub's
 * answer or sent in a query string, never in a request path.
 */
export function environmentName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  if (value.length > MAX_ENVIRONMENT_NAME_LENGTH || value.trim() !== value) return null;
  return UNPRINTABLE.test(value) ? null : value;
}

/** The verdict of a review : GitHub's two words. */
export type ReviewState = 'approved' | 'rejected';

/** A deployment tool : `target` is the account's repository. */
export type DeploymentCall = { readonly target: RepoTarget } & (
  | ({
      readonly tool: typeof TOOL.listDeployments;
      /** Filters of the listing, sent in the query string ; not slice segments. */
      readonly environment: string | undefined;
      readonly ref: string | undefined;
    } & PageRequest)
  | ({
      readonly tool: typeof TOOL.listDeploymentStatuses;
      readonly deploymentId: number;
    } & PageRequest)
  | ({ readonly tool: typeof TOOL.listEnvironments } & PageRequest)
  | { readonly tool: typeof TOOL.listPendingDeployments; readonly runId: number }
  | {
      readonly tool: typeof TOOL.reviewPendingDeployments;
      readonly runId: number;
      /** The run's branch, declared : a slice segment the host checks, checked against the run. */
      readonly branch: string;
      /** The environment reviewed, by its name : a slice segment, the activity names it. */
      readonly environment: string;
      readonly state: ReviewState;
      /** Sent with the review, shown at GitHub ; not a slice segment. */
      readonly comment: string;
    }
);

const DEPLOYMENT_TOOLS: ReadonlySet<string> = new Set([
  TOOL.listDeployments,
  TOOL.listDeploymentStatuses,
  TOOL.listEnvironments,
  TOOL.listPendingDeployments,
  TOOL.reviewPendingDeployments,
]);

/** Whether `tool` is one of the deployment tools `readDeploymentCall` reads. */
export function isDeploymentTool(tool: string): tool is DeploymentCall['tool'] {
  return DEPLOYMENT_TOOLS.has(tool);
}

/** The sentence of a review that does not say the run's branch. */
const RUN_BRANCH_REQUIRED =
  "requires 'branch', the branch of the run (its 'head_branch', as get_workflow_run or list_workflow_runs answers it): the call is checked on it and declined when the run is on another branch";

const NOT_AN_ENVIRONMENT = `'environment' must be an environment's name as GitHub gives it: 1 to ${MAX_ENVIRONMENT_NAME_LENGTH} printable characters`;

/** The arguments of one deployment call on `target`, every identifier checked, or the refusal. */
export function readDeploymentCall(
  tool: DeploymentCall['tool'],
  args: Readonly<Record<string, unknown>>,
  target: RepoTarget,
): DeploymentCall | Denied {
  switch (tool) {
    case TOOL.listDeployments: {
      const environment = optional(args.environment, environmentName);
      if (environment === null) return denied(tool, NOT_AN_ENVIRONMENT);
      const ref = optional(args.ref, revision);
      if (ref === null) return denied(tool, notARevision('ref', args.ref));
      const page = readPage(args);
      if (typeof page === 'string') return denied(tool, page);
      return { tool, target, environment, ref, ...page };
    }
    case TOOL.listDeploymentStatuses: {
      const deploymentId = positiveInteger(args.deployment_id);
      if (deploymentId === null)
        return denied(tool, "requires 'deployment_id', a positive integer");
      const page = readPage(args);
      if (typeof page === 'string') return denied(tool, page);
      return { tool, target, deploymentId, ...page };
    }
    case TOOL.listEnvironments: {
      const page = readPage(args);
      if (typeof page === 'string') return denied(tool, page);
      return { tool, target, ...page };
    }
    case TOOL.listPendingDeployments: {
      const runId = positiveInteger(args.run_id);
      if (runId === null) return denied(tool, "requires 'run_id', a positive integer");
      return { tool, target, runId };
    }
    case TOOL.reviewPendingDeployments:
      return readReview(tool, args, target);
  }
}

function readReview(
  tool: typeof TOOL.reviewPendingDeployments,
  args: Readonly<Record<string, unknown>>,
  target: RepoTarget,
): DeploymentCall | Denied {
  const runId = positiveInteger(args.run_id);
  if (runId === null) return denied(tool, "requires 'run_id', a positive integer");
  if (!isGiven(args.branch)) return denied(tool, RUN_BRANCH_REQUIRED);
  const branch = branchName(args.branch);
  if (branch === null) return denied(tool, notABranch(args.branch));
  if (!isGiven(args.environment)) {
    return denied(tool, "requires 'environment', the name of the environment the run waits on");
  }
  const environment = environmentName(args.environment);
  if (environment === null) return denied(tool, NOT_AN_ENVIRONMENT);
  const state = args.state;
  if (state !== 'approved' && state !== 'rejected') {
    return denied(tool, "requires 'state', 'approved' or 'rejected'");
  }
  const comment = commentBody(args.comment);
  if (comment === null) {
    return denied(
      tool,
      `requires 'comment', the reason GitHub shows with the review: non-blank text of at most ${MAX_COMMENT_BODY_LENGTH} characters`,
    );
  }
  return { tool, target, runId, branch, environment, state, comment };
}
