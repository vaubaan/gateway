/**
 * Arguments of the CI acts of the `github` service : start a workflow
 * (`workflow_dispatch`), re-run a run or only its failed jobs, cancel a run.
 * Read by `readGithubCall` (`call.ts`), with its grammars and the same rule :
 * what is classified is what is sent, a value outside its grammar refuses the
 * call.
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis (acting on CI), §7.4 (a
 *        mission by branch).
 *
 * Each act must hit a branch the mission holds, and the branch is a slice
 * segment the host checks (`repo[R].branch[B].<act>`) :
 *   - a start runs on `ref`, a branch name (the default branch when omitted),
 *     sent to GitHub as `refs/heads/<branch>` so that a tag of the same name
 *     is never what runs. A tag or a commit is refused for want of a branch
 *     (GitHub's dispatch takes no commit) ;
 *   - a re-run or a cancel names a run by its id, which says nothing of its
 *     branch : the caller declares it (`branch`, the run's `head_branch`), the
 *     call is classified on it, and the dispatcher reads the run before acting
 *     and declines unless the run is on that branch of this repository
 *     (`ci-act-guard.ts`, risk model §7.3 : proven before anything leaves).
 *
 * Pure : no IO, no credential, no `Date`.
 */

import { isRecord } from '@vaubaan/plugin-sdk';

import {
  branchName,
  denied,
  isGiven,
  notABranch,
  optional,
  positiveInteger,
  workflowRef,
  type RepoTarget,
} from './call.ts';
import { TOOL } from './identity.ts';
import { defaultBranchOf, isFullSha, type Denied, type GithubScope } from './scope.ts';

/** Most inputs one start sends : GitHub's own limit on `workflow_dispatch` inputs. */
export const MAX_WORKFLOW_INPUTS = 25;
/** Longest input name accepted (characters). */
export const MAX_INPUT_NAME_LENGTH = 100;
/** Longest input value accepted (characters). */
export const MAX_INPUT_VALUE_LENGTH = 65536;

/** An input name of a workflow : a YAML key GitHub accepts (`environment`, `dry_run`, `log-level`). */
const INPUT_NAME = new RegExp(`^[A-Za-z_][A-Za-z0-9_-]{0,${MAX_INPUT_NAME_LENGTH - 1}}$`);

/** A value of `inputs` : a string, a number or a boolean, as a workflow input takes it. */
export type InputValue = string | number | boolean;

/** What `run_workflow` requires of its `inputs` argument, as worded in refusals. */
export const INPUTS_SHAPE = `'inputs' to be an object of at most ${MAX_WORKFLOW_INPUTS} inputs, each named by a letter or '_' then letters, digits, '_' or '-', with a string, number or boolean value`;

function inputValue(value: unknown): InputValue | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  return typeof value === 'string' && value.length <= MAX_INPUT_VALUE_LENGTH ? value : null;
}

/** The `inputs` of `run_workflow`, or `null` unless every name and value fits its grammar. */
function readInputs(value: unknown): Readonly<Record<string, InputValue>> | null {
  if (!isRecord(value) || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > MAX_WORKFLOW_INPUTS) return null;
  const out: Record<string, InputValue> = {};
  for (const [name, raw] of entries) {
    const checked = inputValue(raw);
    if (!INPUT_NAME.test(name) || checked === null) return null;
    out[name] = checked;
  }
  return out;
}

/** A CI act : `target` is the account's repository, `branch` the branch it hits. */
export type CiActCall = { readonly target: RepoTarget; readonly branch: string } & (
  | {
      readonly tool: typeof TOOL.runWorkflow;
      readonly workflowId: string | number;
      /** The workflow's inputs, sent as given ; not slice segments. */
      readonly inputs: Readonly<Record<string, InputValue>> | undefined;
    }
  | {
      readonly tool: typeof TOOL.rerunWorkflowRun | typeof TOOL.rerunFailedJobs;
      readonly runId: number;
      /** Re-run with the runner's debug logging on ; not a slice segment. */
      readonly debugLogging: boolean | undefined;
    }
  | { readonly tool: typeof TOOL.cancelWorkflowRun; readonly runId: number }
);

const CI_ACT_TOOLS: ReadonlySet<string> = new Set([
  TOOL.runWorkflow,
  TOOL.rerunWorkflowRun,
  TOOL.rerunFailedJobs,
  TOOL.cancelWorkflowRun,
]);

/** Whether `tool` is one of the CI acts `readCiActCall` reads. */
export function isCiActTool(tool: string): tool is CiActCall['tool'] {
  return CI_ACT_TOOLS.has(tool);
}

/** The sentence of a re-run or cancel that does not say the run's branch. */
const RUN_BRANCH_REQUIRED =
  "requires 'branch', the branch of the run (its 'head_branch', as get_workflow_run or list_workflow_runs answers it): the call is checked on it and declined when the run is on another branch";

/** The arguments of one CI act on `target`, every identifier checked, or the refusal. */
export function readCiActCall(
  tool: CiActCall['tool'],
  args: Readonly<Record<string, unknown>>,
  target: RepoTarget,
  scope: GithubScope,
): CiActCall | Denied {
  if (tool === TOOL.runWorkflow) {
    if (!isGiven(args.workflow_id)) {
      return denied(tool, "requires 'workflow_id', a workflow id or a workflow file name");
    }
    const workflowId = workflowRef(args.workflow_id);
    if (workflowId === null) {
      return denied(tool, "'workflow_id' must be a workflow id or a workflow file name");
    }
    const branch = readStartRef(args.ref, scope, target);
    if (typeof branch !== 'string') return denied(tool, branch.denied);
    const inputs = optional(args.inputs, readInputs);
    if (inputs === null) return denied(tool, `requires ${INPUTS_SHAPE}`);
    return { tool, target, branch, workflowId, inputs };
  }
  const runId = positiveInteger(args.run_id);
  if (runId === null) return denied(tool, "requires 'run_id', a positive integer");
  if (!isGiven(args.branch)) return denied(tool, RUN_BRANCH_REQUIRED);
  const branch = branchName(args.branch);
  if (branch === null) return denied(tool, notABranch(args.branch));
  if (tool === TOOL.cancelWorkflowRun) return { tool, target, branch, runId };
  const debugLogging = optional(args.enable_debug_logging, (v) =>
    typeof v === 'boolean' ? v : null,
  );
  if (debugLogging === null) return denied(tool, "'enable_debug_logging' must be true or false");
  return { tool, target, branch, runId, debugLogging };
}

/**
 * The branch a start runs on : `ref` when it is a branch name, the default branch when
 * omitted. A commit is refused (GitHub's dispatch runs a branch or a tag, never a commit),
 * and so is a ref spelling (`refs/tags/v1`) : the gateway checks a branch.
 */
function readStartRef(value: unknown, scope: GithubScope, target: RepoTarget): string | Denied {
  if (!isGiven(value)) return defaultBranchOf(scope, target, 'ref');
  if (typeof value === 'string' && isFullSha(value)) {
    return {
      denied:
        "'ref' must be a branch name: GitHub starts a workflow on a branch or a tag, never on a commit, and the gateway checks a branch",
    };
  }
  const branch = branchName(value);
  return branch ?? { denied: notABranch(value) };
}

/** The ref a start sends : the branch, fully spelt so that no tag of the same name is run. */
export function startRefOf(branch: string): string {
  return `refs/heads/${branch}`;
}
