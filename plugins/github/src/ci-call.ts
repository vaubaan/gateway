/**
 * Arguments of the CI reads of the `github` service : workflow runs, their
 * jobs and logs, commit statuses. Read by
 * `readGithubCall` (`call.ts`), with its grammars and the same rule : what is
 * classified is what is sent, a value outside its grammar refuses the call.
 *
 * Pure : no IO, no credential, no `Date`.
 */

import {
  branchName,
  denied,
  isGiven,
  notABranch,
  notARevision,
  optional,
  positiveInteger,
  readPage,
  revision,
  type PageRequest,
  workflowRef,
  type RepoTarget,
} from './call.ts';
import { TOOL } from './identity.ts';
import type { Denied } from './scope.ts';

/** A full commit SHA, lowercase hex : SHA-1 (40) or SHA-256 (64), what GitHub's `head_sha` filter compares. */
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** The `head_sha` of `list_workflow_runs` : a full commit SHA, or `null`. */
export function commitSha(value: unknown): string | null {
  return typeof value === 'string' && COMMIT_SHA.test(value) ? value : null;
}

/** An event that triggers a workflow, as GitHub names it (`push`, `pull_request`, `workflow_dispatch`). */
const EVENT_NAME = /^[a-z_]{1,64}$/;

/** The `event` of `list_workflow_runs`, or `null`. */
export function eventName(value: unknown): string | null {
  return typeof value === 'string' && EVENT_NAME.test(value) ? value : null;
}

/** Default of `max_bytes` on `get_job_logs` : 64 KiB, enough for the end of a failed step. */
export const JOB_LOG_DEFAULT_BYTES = 64 * 1024;
/** Most bytes of a job log one call returns (1 MiB). */
export const JOB_LOG_MAX_BYTES = 1024 * 1024;

/** `max_bytes` of `get_job_logs` : an integer from 1 to `JOB_LOG_MAX_BYTES`, or `null`. */
export function logByteCount(value: unknown): number | null {
  const n = positiveInteger(value);
  return n !== null && n <= JOB_LOG_MAX_BYTES ? n : null;
}

/** The `filter` of `list_workflow_jobs` : the latest attempt of the run, or every attempt. */
export type AttemptFilter = 'latest' | 'all';

function attemptFilter(value: unknown): AttemptFilter | null {
  return value === 'latest' || value === 'all' ? value : null;
}

/** A CI read : `target` is one of the mission's repositories. */
export type CiCall = { readonly target: RepoTarget } & (
  | ({
      readonly tool: typeof TOOL.listWorkflowRuns;
      readonly workflowId: string | number | undefined;
      /** Filters of the listing, sent in the query string ; not slice segments. */
      readonly branch: string | undefined;
      readonly headSha: string | undefined;
      readonly event: string | undefined;
    } & PageRequest)
  | { readonly tool: typeof TOOL.getWorkflowRun; readonly runId: number }
  | ({
      readonly tool: typeof TOOL.listWorkflowJobs;
      readonly runId: number;
      /** Which attempts of the run, sent in the query string ; not a slice segment. */
      readonly filter: AttemptFilter | undefined;
    } & PageRequest)
  | {
      readonly tool: typeof TOOL.getJobLogs;
      readonly jobId: number;
      /** Most bytes of the log returned. */
      readonly maxBytes: number;
      /** Keep the end of the log rather than its beginning. */
      readonly tail: boolean;
    }
  | ({ readonly tool: typeof TOOL.listCommitStatuses; readonly ref: string } & PageRequest)
);

const CI_TOOLS: ReadonlySet<string> = new Set([
  TOOL.listWorkflowRuns,
  TOOL.getWorkflowRun,
  TOOL.listWorkflowJobs,
  TOOL.getJobLogs,
  TOOL.listCommitStatuses,
]);

/** Whether `tool` is one of the CI reads `readCiCall` reads. */
export function isCiTool(tool: string): tool is CiCall['tool'] {
  return CI_TOOLS.has(tool);
}

/** The arguments of one CI read on `target`, every identifier checked, or the refusal. */
export function readCiCall(
  tool: CiCall['tool'],
  args: Readonly<Record<string, unknown>>,
  target: RepoTarget,
): CiCall | Denied {
  switch (tool) {
    case TOOL.listWorkflowRuns: {
      const workflowId = optional(args.workflow_id, workflowRef);
      if (workflowId === null) {
        return denied(tool, "'workflow_id' must be a workflow id or a workflow file name");
      }
      const branch = optional(args.branch, branchName);
      if (branch === null) return denied(tool, notABranch(args.branch));
      const headSha = optional(args.head_sha, commitSha);
      if (headSha === null) {
        return denied(tool, "'head_sha' must be a full commit SHA, 40 lowercase hex characters");
      }
      const event = optional(args.event, eventName);
      if (event === null) {
        return denied(tool, "'event' must be an event name such as 'push' or 'pull_request'");
      }
      const page = readPage(args);
      if (typeof page === 'string') return denied(tool, page);
      return { tool, target, workflowId, branch, headSha, event, ...page };
    }
    case TOOL.getWorkflowRun: {
      const runId = positiveInteger(args.run_id);
      if (runId === null) return denied(tool, "requires 'run_id', a positive integer");
      return { tool, target, runId };
    }
    case TOOL.listWorkflowJobs: {
      const runId = positiveInteger(args.run_id);
      if (runId === null) return denied(tool, "requires 'run_id', a positive integer");
      const filter = optional(args.filter, attemptFilter);
      if (filter === null) return denied(tool, "'filter' must be 'latest' or 'all'");
      const page = readPage(args);
      if (typeof page === 'string') return denied(tool, page);
      return { tool, target, runId, filter, ...page };
    }
    case TOOL.getJobLogs: {
      const jobId = positiveInteger(args.job_id);
      if (jobId === null) return denied(tool, "requires 'job_id', a positive integer");
      const maxBytes = optional(args.max_bytes, logByteCount);
      if (maxBytes === null) {
        return denied(tool, `'max_bytes' must be an integer from 1 to ${JOB_LOG_MAX_BYTES}`);
      }
      const tail = optional(args.tail, (v) => (typeof v === 'boolean' ? v : null));
      if (tail === null) return denied(tool, "'tail' must be true or false");
      return {
        tool,
        target,
        jobId,
        maxBytes: maxBytes ?? JOB_LOG_DEFAULT_BYTES,
        tail: tail ?? false,
      };
    }
    case TOOL.listCommitStatuses: {
      if (!isGiven(args.ref)) return denied(tool, "requires 'ref', a commit, a branch or a tag");
      const ref = revision(args.ref);
      if (ref === null) return denied(tool, notARevision('ref', args.ref));
      const page = readPage(args);
      if (typeof page === 'string') return denied(tool, page);
      return { tool, target, ref, ...page };
    }
  }
}
