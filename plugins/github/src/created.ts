/**
 * `ServicePlugin.createdResources` for GitHub (SDK 6 `creatingTools`): the branch
 * `create_branch` made, read from GitHub's answer and described as discovery describes a
 * branch, so the account holds it at once and its rules place it. The answer is untrusted:
 * its `ref` must be `refs/heads/<the branch asked for>`, read through the branch grammar.
 *
 * Its protection: GitHub's answer to a new ref does not say it, and a rule by pattern may
 * protect the branch from its creation. The discovery that follows runs off the request path,
 * so another call may be decided on the branch before it reads the fact: until then the branch
 * is recorded `protected`, the value under which every rule on protection treats it as the
 * strictest case. A missing value would not do: it matches no glob, so a negated condition
 * (`not protection protected`) would hold.
 */
import { jsonObjectsOf, type McpToolResult, type Resource } from '@vaubaan/plugin-sdk';

import { branchName, repoFullName } from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { DEFAULT_BRANCH_MARK } from './paths.ts';
import { BRANCH_TYPE, PROTECTION_FIELD } from './resource-types.ts';
import { branchRefOf } from './scope.ts';

const HEADS = 'refs/heads/';

/** The branch `create_branch` made, or `[]` when the answer does not say it. */
export function createdGithubResources(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  result: McpToolResult,
): readonly Resource[] {
  if (tool !== TOOL.createBranch) return [];
  const target =
    typeof args.owner === 'string' && typeof args.repo === 'string'
      ? repoFullName(`${args.owner}/${args.repo}`)
      : null;
  const asked = branchName(args.branch);
  if (target === null || asked === null) return [];
  const answer = jsonObjectsOf(result).find(
    (o) =>
      typeof o.ref === 'string' &&
      o.ref.startsWith(HEADS) &&
      branchName(o.ref.slice(HEADS.length)) === asked,
  );
  if (answer === undefined) return [];
  // Said only by an answer that carries it; otherwise the strictest case (see above).
  const protection = answer.protected === false ? 'unprotected' : 'protected';
  return [
    {
      service: SERVICE_ID,
      ref: branchRefOf(target, asked),
      displayName: asked,
      type: BRANCH_TYPE,
      parent: target.ref,
      fields: { [PROTECTION_FIELD]: protection },
      metadata: { repository: target.ref, [DEFAULT_BRANCH_MARK]: false },
    },
  ];
}
