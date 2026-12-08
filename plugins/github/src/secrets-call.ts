/**
 * Arguments of the secret and variable tools of the `github` service : the
 * names of the repository's Actions secrets, its variables read, a secret set
 * or deleted, a variable written or deleted. Read by `readGithubCall`
 * (`call.ts`), with its grammars and the same rule : what is classified is
 * what is sent, a value outside its grammar refuses the call.
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis (secrets and variables),
 *        §7.4 (repository-wide calls).
 *
 * Repository-level only : an environment's secrets and variables would need
 * the token's Environments permission, which also changes an environment's
 * protection rules (its required reviewers), so no tool reaches them.
 *
 * A secret's or a variable's name is GitHub's : letters, digits and `_`, not
 * starting with a digit nor with `GITHUB_`, case aside. GitHub keeps it in
 * capitals ; it is read in capitals here, so the slice, the request and the
 * answer name it alike. Names are slice segments.
 *
 * A secret's value is never quoted : not by a refusal of this module, not in
 * the call's slices. It leaves this module only for the dispatcher, which
 * seals it (`secrets-seal.ts`) before anything is sent.
 *
 * Pure : no IO, no credential, no `Date`.
 */

import { denied, isGiven, readPage, type PageRequest, type RepoTarget } from './call.ts';
import { TOOL } from './identity.ts';
import type { Denied } from './scope.ts';

/** Longest secret or variable name accepted (characters). */
export const MAX_SECRET_NAME_LENGTH = 255;
/** Largest secret or variable value GitHub keeps : 48 KiB, in UTF-8 bytes. */
export const MAX_SECRET_VALUE_BYTES = 48 * 1024;

const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED_PREFIX = /^GITHUB_/i;
const UTF8 = new TextEncoder();

/** A secret's or a variable's name, in capitals as GitHub keeps it, or `null`. */
export function secretName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_SECRET_NAME_LENGTH) return null;
  if (!SECRET_NAME.test(value) || RESERVED_PREFIX.test(value)) return null;
  return value.toUpperCase();
}

/** A secret's or a variable's value : a non-empty string up to 48 KiB. Never quoted back. */
function storedValue(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  return UTF8.encode(value).length <= MAX_SECRET_VALUE_BYTES ? value : null;
}

/** A secret or variable tool : `target` is the account's repository. */
export type SecretsCall = { readonly target: RepoTarget } & (
  | ({ readonly tool: typeof TOOL.listSecrets } & PageRequest)
  | {
      readonly tool: typeof TOOL.setSecret;
      readonly name: string;
      /** The clear value : sealed before it is sent, never a slice, never in an answer. */
      readonly value: string;
    }
  | { readonly tool: typeof TOOL.deleteSecret; readonly name: string }
  | ({ readonly tool: typeof TOOL.listVariables } & PageRequest)
  | { readonly tool: typeof TOOL.getVariable; readonly name: string }
  | { readonly tool: typeof TOOL.setVariable; readonly name: string; readonly value: string }
  | { readonly tool: typeof TOOL.deleteVariable; readonly name: string }
);

const SECRETS_TOOLS: ReadonlySet<string> = new Set([
  TOOL.listSecrets,
  TOOL.setSecret,
  TOOL.deleteSecret,
  TOOL.listVariables,
  TOOL.getVariable,
  TOOL.setVariable,
  TOOL.deleteVariable,
]);

/** Whether `tool` is one of the secret and variable tools `readSecretsCall` reads. */
export function isSecretsTool(tool: string): tool is SecretsCall['tool'] {
  return SECRETS_TOOLS.has(tool);
}

const NAME_SHAPE = `'name' must be a name as GitHub takes it: letters, digits and '_', not starting with a digit nor with 'GITHUB_', at most ${MAX_SECRET_NAME_LENGTH} characters`;
const VALUE_SHAPE = `'value' must be a non-empty string of at most ${MAX_SECRET_VALUE_BYTES} bytes (its content is not repeated here)`;

/** The arguments of one secret or variable call on `target`, every identifier checked, or the refusal. */
export function readSecretsCall(
  tool: SecretsCall['tool'],
  args: Readonly<Record<string, unknown>>,
  target: RepoTarget,
): SecretsCall | Denied {
  if (tool === TOOL.listSecrets || tool === TOOL.listVariables) {
    const page = readPage(args);
    if (typeof page === 'string') return denied(tool, page);
    return { tool, target, ...page };
  }
  if (!isGiven(args.name)) return denied(tool, "requires 'name'");
  const name = secretName(args.name);
  if (name === null) return denied(tool, NAME_SHAPE);
  switch (tool) {
    case TOOL.deleteSecret:
    case TOOL.getVariable:
    case TOOL.deleteVariable:
      return { tool, target, name };
    case TOOL.setSecret:
    case TOOL.setVariable: {
      const value = storedValue(args.value);
      if (value === null) return denied(tool, VALUE_SHAPE);
      return { tool, target, name, value };
    }
  }
}
