/**
 * Arguments of `update_pull_request`, the edit of a pull request : its title,
 * its body, its base branch, its draft state. Read by `readGithubCall`
 * (`call.ts`), with its grammars and the same rule : what is classified is
 * what is sent, a value outside its grammar refuses the call.
 *
 * The title and the body are an issue's (one grammar each). A new base is a
 * proposal to that branch, classified as `create_pull_request`'s. `draft` is
 * a boolean : `false` marks a draft ready for review, `true` turns it back
 * into a draft ; GitHub changes it in GraphQL only (`octokit-dispatch.ts`).
 *
 * Pure : no IO, no credential, no `Date`.
 */

import {
  MAX_ISSUE_BODY_LENGTH,
  MAX_ISSUE_TITLE_LENGTH,
  branchName,
  denied,
  issueBody,
  issueTitle,
  notABranch,
  optional,
  positiveInteger,
  type RepoTarget,
} from './call.ts';
import type { TOOL } from './identity.ts';
import type { Denied } from './scope.ts';

/** The edit of a pull request : an absent field is left unchanged. */
export interface PullEditCall {
  readonly tool: typeof TOOL.updatePullRequest;
  readonly target: RepoTarget;
  readonly pullNumber: number;
  /** The new title, trimmed. */
  readonly title: string | undefined;
  /** The new body, as given ; `''` clears the description. */
  readonly body: string | undefined;
  /** The new base branch : a proposal to it, classified on. */
  readonly base: string | undefined;
  /** `true` back to draft, `false` ready for review. */
  readonly draft: boolean | undefined;
}

export function readPullEditCall(
  tool: typeof TOOL.updatePullRequest,
  args: Readonly<Record<string, unknown>>,
  target: RepoTarget,
): PullEditCall | Denied {
  const pullNumber = positiveInteger(args.pull_number);
  if (pullNumber === null) return denied(tool, "requires 'pull_number'");
  const title = optional(args.title, issueTitle);
  if (title === null) {
    return denied(
      tool,
      `'title' must be 1 to ${MAX_ISSUE_TITLE_LENGTH} printable characters once trimmed`,
    );
  }
  // `body: ''` is a value (it clears the description), not an absent argument.
  const body = args.body === undefined || args.body === null ? undefined : issueBody(args.body);
  if (body === null) {
    return denied(tool, `'body' must be text of at most ${MAX_ISSUE_BODY_LENGTH} characters`);
  }
  const base = optional(args.base, branchName);
  if (base === null) return denied(tool, notABranch(args.base));
  if (args.draft !== undefined && typeof args.draft !== 'boolean') {
    return denied(tool, "'draft' must be true (back to draft) or false (ready for review)");
  }
  const draft = args.draft;
  if (title === undefined && body === undefined && base === undefined && draft === undefined) {
    return denied(tool, "requires 'title', 'body', 'base' or 'draft'");
  }
  return { tool, target, pullNumber, title, body, base, draft };
}
