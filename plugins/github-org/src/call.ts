/**
 * The one reader of a `github-org` call, shared by `classify` and `execute` : every
 * identifier and every argument a request carries is read here, by its grammar, into a
 * checked call. `classify` prices the checked call ; `execute` builds its requests from
 * it, field by field, never from `args` (ADR
 * plugin-identifiers-one-grammar-for-classify-and-execute).
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis. Handbook :
 * docs/handbook/services/github-org.md ("Identifiers").
 *
 * A secret's or a variable's name is GitHub's : letters, digits and `_`, not starting
 * with a digit nor with `GITHUB_`, case aside ; read in capitals, as GitHub keeps it, so
 * the slice, the request and the answer name it alike (the GitHub plugin's grammar,
 * copied). A repository is named `owner/name` ; its owner must be the account's
 * organization when the reader is told it (always at `execute`, from the account's
 * credential ; at `classify` from the account's public fields).
 *
 * A secret's value is never quoted : not by a refusal of this module, not in a slice.
 * It leaves this module only for `execute`, which seals it before anything is sent.
 *
 * Pure : no IO, no credential, no `Date`.
 */

import { TOOL } from './identity.ts';

// ─── grammars ──────────────────────────────────────────────────────────────

/** Longest secret or variable name accepted (characters). */
export const MAX_NAME_LENGTH = 255;
/** Largest secret or variable value GitHub keeps : 48 KiB, in UTF-8 bytes. */
export const MAX_VALUE_BYTES = 48 * 1024;
/** Most repositories one call names : each is looked up once before anything is written. */
export const MAX_REPOSITORIES = 100;
/** GitHub's page sizes : 100 secrets, 30 variables, 100 repositories. */
export const MAX_PER_PAGE = 100;
export const MAX_VARIABLES_PER_PAGE = 30;
export const MAX_PAGE = 1000;

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED_PREFIX = /^GITHUB_/i;
/** An organization or user login : alphanumerics and inner hyphens, 1 to 39. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
/** A repository name : GitHub's grammar, never `.` nor `..`. */
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const DIGITS = /^[1-9][0-9]{0,6}$/;
const UTF8 = new TextEncoder();

/** A secret's or a variable's name, in capitals as GitHub keeps it, or `null`. */
export function actionsName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_NAME_LENGTH) return null;
  if (!NAME.test(value) || RESERVED_PREFIX.test(value)) return null;
  return value.toUpperCase();
}

/** An organization login, or `null`. */
export function orgLogin(value: unknown): string | null {
  return typeof value === 'string' && LOGIN.test(value) ? value : null;
}

/** A repository of the organization, as a call names it. */
export interface RepoName {
  readonly owner: string;
  readonly name: string;
  /** `owner/name`. */
  readonly full: string;
}

/** `owner/name` by the two grammars, or `null`. */
export function repoName(value: unknown): RepoName | null {
  if (typeof value !== 'string') return null;
  const parts = value.split('/');
  if (parts.length !== 2) return null;
  const owner = orgLogin(parts[0]);
  const name = parts[1] ?? '';
  if (owner === null || !REPO.test(name) || name === '.' || name === '..') return null;
  return { owner, name, full: `${owner}/${name}` };
}

/** A value : a non-empty string up to 48 KiB. Never quoted back. */
function storedValue(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  return UTF8.encode(value).length <= MAX_VALUE_BYTES ? value : null;
}

// ─── the checked call ──────────────────────────────────────────────────────

/** Which repositories read a secret or a variable, as GitHub words it. */
export const VISIBILITIES = ['all', 'private', 'selected'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

/** A reach given by a call : every repository, every private one, or the ones named. */
export type Reach =
  | { readonly visibility: 'all' | 'private' }
  | { readonly visibility: 'selected'; readonly repositories: readonly RepoName[] };

export interface Page {
  readonly perPage?: number;
  readonly page?: number;
}

/** The store of each kind : `secrets` or `variables`. */
export type Kind = 'secret' | 'variable';

export type OrgCall =
  | { readonly kind: 'list'; readonly of: Kind; readonly page: Page }
  | {
      readonly kind: 'list-repositories';
      readonly of: Kind;
      readonly name: string;
      readonly page: Page;
    }
  | { readonly kind: 'get-variable'; readonly of: 'variable'; readonly name: string }
  | {
      readonly kind: 'set';
      readonly of: Kind;
      readonly name: string;
      /** The clear value : for a secret, sealed before it is sent, never a slice, never in an answer. */
      readonly value: string;
      /** Absent : an existing one keeps its reach ; a new one reaches no repository. */
      readonly reach?: Reach;
    }
  | {
      readonly kind: 'set-repositories';
      readonly of: Kind;
      readonly name: string;
      readonly repositories: readonly RepoName[];
    }
  | { readonly kind: 'delete'; readonly of: Kind; readonly name: string };

export interface Denied {
  readonly denied: string;
}

export function isDenied(read: unknown): read is Denied {
  return typeof read === 'object' && read !== null && 'denied' in read;
}

type Args = Readonly<Record<string, unknown>>;

// ─── refusal sentences, shared with the tests ──────────────────────────────

export const NAME_SHAPE = `'name' must be a name as GitHub takes it: letters, digits and '_', not starting with a digit nor with 'GITHUB_', at most ${MAX_NAME_LENGTH} characters`;
export const VALUE_SHAPE = `'value' must be a non-empty string of at most ${MAX_VALUE_BYTES} bytes (its content is not repeated here)`;
export const VISIBILITY_SHAPE = "'visibility' must be 'all', 'private' or 'selected'";
export const REPOSITORIES_SHAPE = `'repositories' must be a list of at most ${MAX_REPOSITORIES} repositories, each 'owner/name', each once`;
export const REPOSITORIES_NEED_SELECTED =
  "'repositories' names who reads it only with visibility 'selected'; with 'all' or 'private' every (private) repository of the organization does";

/** The refusal of a repository outside the account's organization. */
export function notInOrganization(repo: string, org: string): string {
  return `repository '${repo.slice(0, 140)}' is not in the organization ${org}: only its own repositories can read its secrets and variables`;
}

// ─── arguments ─────────────────────────────────────────────────────────────

function readPage(args: Args, max: number): Page | Denied {
  const page: { perPage?: number; page?: number } = {};
  for (const [key, bound, field] of [
    ['per_page', max, 'perPage'],
    ['page', MAX_PAGE, 'page'],
  ] as const) {
    const raw = args[key];
    if (raw === undefined) continue;
    const n =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && DIGITS.test(raw)
          ? Number(raw)
          : NaN;
    if (!Number.isSafeInteger(n) || n < 1 || n > bound) {
      return { denied: `'${key}' must be an integer from 1 to ${bound}` };
    }
    page[field] = n;
  }
  return page;
}

function readRepositories(value: unknown, org: string | null): readonly RepoName[] | Denied {
  if (!Array.isArray(value) || value.length > MAX_REPOSITORIES)
    return { denied: REPOSITORIES_SHAPE };
  const out: RepoName[] = [];
  for (const raw of value) {
    const repo = repoName(raw);
    if (repo === null) return { denied: REPOSITORIES_SHAPE };
    if (out.some((r) => r.full.toLowerCase() === repo.full.toLowerCase())) {
      return { denied: REPOSITORIES_SHAPE };
    }
    if (org !== null && repo.owner.toLowerCase() !== org.toLowerCase()) {
      return { denied: notInOrganization(repo.full, org) };
    }
    out.push(repo);
  }
  return out;
}

/** The reach a `set_*` call gives, `undefined` when it gives none. */
function readReach(args: Args, org: string | null): Reach | undefined | Denied {
  if (args.visibility === undefined) {
    return args.repositories === undefined ? undefined : { denied: REPOSITORIES_NEED_SELECTED };
  }
  const visibility = VISIBILITIES.find((v) => v === args.visibility);
  if (visibility === undefined) return { denied: VISIBILITY_SHAPE };
  if (visibility !== 'selected') {
    return args.repositories === undefined
      ? { visibility }
      : { denied: REPOSITORIES_NEED_SELECTED };
  }
  const repositories = readRepositories(args.repositories ?? [], org);
  return isDenied(repositories) ? repositories : { visibility, repositories };
}

const SECRET_TOOLS: ReadonlySet<string> = new Set([
  TOOL.listSecrets,
  TOOL.listSecretRepositories,
  TOOL.setSecret,
  TOOL.setSecretRepositories,
  TOOL.deleteSecret,
]);
const VARIABLE_TOOLS: ReadonlySet<string> = new Set([
  TOOL.listVariables,
  TOOL.getVariable,
  TOOL.listVariableRepositories,
  TOOL.setVariable,
  TOOL.setVariableRepositories,
  TOOL.deleteVariable,
]);

/**
 * The checked call of `tool`, or the refusal. `org` is the account's organization when
 * the reader is told it : a repository of another owner is then refused.
 */
export function readOrgCall(tool: string, args: Args, org: string | null): OrgCall | Denied {
  const of: Kind | null = SECRET_TOOLS.has(tool)
    ? 'secret'
    : VARIABLE_TOOLS.has(tool)
      ? 'variable'
      : null;
  if (of === null) return { denied: `unknown tool '${tool.slice(0, 120)}'` };
  if (tool === TOOL.listSecrets || tool === TOOL.listVariables) {
    const page = readPage(args, of === 'secret' ? MAX_PER_PAGE : MAX_VARIABLES_PER_PAGE);
    return isDenied(page) ? page : { kind: 'list', of, page };
  }
  if (args.name === undefined) return { denied: "requires 'name'" };
  const name = actionsName(args.name);
  if (name === null) return { denied: NAME_SHAPE };
  switch (tool) {
    case TOOL.listSecretRepositories:
    case TOOL.listVariableRepositories: {
      const page = readPage(args, MAX_PER_PAGE);
      return isDenied(page) ? page : { kind: 'list-repositories', of, name, page };
    }
    case TOOL.getVariable:
      return { kind: 'get-variable', of: 'variable', name };
    case TOOL.deleteSecret:
    case TOOL.deleteVariable:
      return { kind: 'delete', of, name };
    case TOOL.setSecretRepositories:
    case TOOL.setVariableRepositories: {
      if (args.repositories === undefined) return { denied: "requires 'repositories'" };
      const repositories = readRepositories(args.repositories, org);
      return isDenied(repositories)
        ? repositories
        : { kind: 'set-repositories', of, name, repositories };
    }
    case TOOL.setSecret:
    case TOOL.setVariable: {
      const value = storedValue(args.value);
      if (value === null) return { denied: VALUE_SHAPE };
      const reach = readReach(args, org);
      if (isDenied(reach)) return reach;
      return { kind: 'set', of, name, value, ...(reach === undefined ? {} : { reach }) };
    }
    default:
      return { denied: `unknown tool '${tool.slice(0, 120)}'` };
  }
}
