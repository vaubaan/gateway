/**
 * Arguments of the artifact tools of the `github` service : list the
 * artifacts of a run, read one (its files, the text of one of them), delete
 * one. Read by `readGithubCall` (`call.ts`), with its grammars and the same
 * rule : what is classified is what is sent, a value outside its grammar
 * refuses the call.
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis (acting on CI : what a run
 *        produced), §7.4 (a mission by branch).
 *
 * What a run produced is read on the run's branch, as a file is read on its
 * branch : a run id or an artifact id names no branch, so the caller declares
 * it (`branch`, the run's `head_branch`), the call is classified on it
 * (`repo[R].branch[B].…`, a segment the host checks against the mission), and
 * the dispatcher reads the run or the artifact before answering and declines
 * unless it is on that branch of this repository (`run-branch.ts`, risk model
 * §7.3 : proven before anything leaves).
 *
 * Pure : no IO, no credential, no `Date`.
 */

import {
  MAX_PATH_LENGTH,
  UNPRINTABLE,
  branchName,
  denied,
  isGiven,
  notABranch,
  optional,
  positiveInteger,
  readPage,
  type PageRequest,
  type RepoTarget,
} from './call.ts';
import { TOOL } from './identity.ts';
import type { Denied } from './scope.ts';

/** An artifact tool : `target` is the account's repository, `branch` the run's branch, declared. */
export type ArtifactCall = { readonly target: RepoTarget; readonly branch: string } & (
  | ({ readonly tool: typeof TOOL.listRunArtifacts; readonly runId: number } & PageRequest)
  | {
      readonly tool: typeof TOOL.readArtifact;
      readonly artifactId: number;
      /** The file of the artifact whose text is returned ; matched in the archive, never sent. */
      readonly path: string | undefined;
    }
  | { readonly tool: typeof TOOL.deleteArtifact; readonly artifactId: number }
);

const ARTIFACT_TOOLS: ReadonlySet<string> = new Set([
  TOOL.listRunArtifacts,
  TOOL.readArtifact,
  TOOL.deleteArtifact,
]);

/** Whether `tool` is one of the artifact tools `readArtifactCall` reads. */
export function isArtifactTool(tool: string): tool is ArtifactCall['tool'] {
  return ARTIFACT_TOOLS.has(tool);
}

/** A file of an artifact, as its archive names it : printable, 1 to `MAX_PATH_LENGTH` characters, not a folder. */
export function artifactFilePath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_LENGTH) {
    return null;
  }
  return UNPRINTABLE.test(value) || value.endsWith('/') ? null : value;
}

/** The sentence of an artifact call that does not say the run's branch. */
const BRANCH_REQUIRED =
  "requires 'branch', the branch of the run (its 'head_branch', as get_workflow_run or list_workflow_runs answers it): the call is checked on it and declined when the run is on another branch";

/** The arguments of one artifact call on `target`, every identifier checked, or the refusal. */
export function readArtifactCall(
  tool: ArtifactCall['tool'],
  args: Readonly<Record<string, unknown>>,
  target: RepoTarget,
): ArtifactCall | Denied {
  if (!isGiven(args.branch)) return denied(tool, BRANCH_REQUIRED);
  const branch = branchName(args.branch);
  if (branch === null) return denied(tool, notABranch(args.branch));
  if (tool === TOOL.listRunArtifacts) {
    const runId = positiveInteger(args.run_id);
    if (runId === null) return denied(tool, "requires 'run_id', a positive integer");
    const page = readPage(args);
    if (typeof page === 'string') return denied(tool, page);
    return { tool, target, branch, runId, ...page };
  }
  const artifactId = positiveInteger(args.artifact_id);
  if (artifactId === null) return denied(tool, "requires 'artifact_id', a positive integer");
  if (tool === TOOL.deleteArtifact) return { tool, target, branch, artifactId };
  const path = optional(args.path, artifactFilePath);
  if (path === null) {
    return denied(tool, "'path' must be the name of a file of the artifact, as its list gives it");
  }
  return { tool, target, branch, artifactId, path };
}
