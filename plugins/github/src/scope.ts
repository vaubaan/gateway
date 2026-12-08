/**
 * What a GitHub call may name: the account's one repository and the branches a mission
 * is shown (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment
 * 2026-12-08 "GitHub granted by branch"; risk model §7.4).
 *
 * An account is one repository, named on the connect form; its items are its branches
 * (`acme/web:main`, `paths.ts`). A call names the repository by `owner`/`repo` (or the
 * git remote's path): any other is refused. The branch it acts on is a slice segment the
 * host checks against the mission (a branch made since the last discovery included).
 * Three things are read off the branches the classifier is shown, the mission's own at
 * the door:
 *
 *   - the default branch, which a call that omits its optional branch acts on (a file or
 *     the commits read without `ref`/`sha`, a merge without `base`, a release without
 *     `target_commitish`): that branch must then be one the mission holds;
 *   - a release's branch, and a branch whose protection is read or changed, which are
 *     not slice segments of their own (`release.W`, `branch-protection[B]`): held, or
 *     the call is refused with the sentence below.
 *
 * Pure : no IO.
 */

import { qualifiedRef, topRefOf, type Resource } from '@vaubaan/plugin-sdk';

import { ownerName, repoFullName, repoName, type RepoTarget } from './call.ts';
import { SERVICE_ID } from './identity.ts';
import { DEFAULT_BRANCH_MARK } from './paths.ts';

/**
 * Why an account that names no repository is not served: made before the form asked
 * for one (2026-11-16), it may reach several, and a mission now holds branches of one.
 */
export const NOT_ONE_REPOSITORY =
  'this GitHub account was connected before an account named its one repository: GitHub accounts now hold one repository and a mission holds its branches, so this account is no longer served. Its owner reconnects it from Accounts, naming the repository, then edits its missions to hold branches.';

/** The account's repository and the branches of it the reader is shown. */
export interface GithubScope {
  /** The account's one repository; `null`: an account made before it was asked. */
  readonly repository: RepoTarget | null;
  /** The GitHub resources shown (branches): the mission's at the door. */
  readonly branches: readonly Resource[];
}

export interface Denied {
  readonly denied: string;
}

/** A full commit SHA: a revision naming no branch. */
const FULL_SHA = /^[0-9a-f]{40}$/i;

/** Whether a revision is a full commit SHA. */
export function isFullSha(value: string): boolean {
  return FULL_SHA.test(value);
}

/** The scope of an account from its repository field and the resources shown. */
export function githubScopeOf(
  repository: RepoTarget | null,
  resources: readonly Resource[],
): GithubScope {
  return { repository, branches: resources.filter((r) => r.service === SERVICE_ID) };
}

/**
 * The one repository the branches shown are in, or `null`: what a classifier given no
 * account reads (the plugin's samples, the site's build, the test kit). The host always
 * gives the account, whose form field alone names the repository then.
 */
export function repositoryOfBranches(resources: readonly Resource[]): RepoTarget | null {
  const tops = new Set(
    resources.filter((r) => r.service === SERVICE_ID).map((r) => topRefOf(r.ref)),
  );
  const [only] = tops;
  return tops.size === 1 ? repoFullName(only) : null;
}

/**
 * `owner` + `repo` as the account's repository, compared case aside as GitHub does,
 * answered in the account's spelling (the one its branches' refs carry). Both must be
 * well-formed names on their own: `owner: 'a/b', repo: 'c'` never stands for `a/b/c`.
 */
export function resolveRepo(
  args: Readonly<Record<string, unknown>>,
  scope: GithubScope,
): RepoTarget | Denied {
  const { owner, repo } = args;
  if (typeof owner !== 'string' || owner === '' || typeof repo !== 'string' || repo === '') {
    return { denied: "requires string 'owner' and 'repo'" };
  }
  return matchRepository(
    `${owner}/${repo}`,
    ownerName(owner) !== null && repoName(repo) !== null,
    scope,
  );
}

/** A repository named in one string (`owner/repo`, the git remote's path) as the account's. */
export function matchRepository(
  named: string,
  wellFormed: boolean,
  scope: GithubScope,
): RepoTarget | Denied {
  const own = scope.repository;
  if (own === null) return { denied: NOT_ONE_REPOSITORY };
  if (!wellFormed || named.toLowerCase() !== own.ref.toLowerCase()) {
    return {
      denied: `github repository '${named.slice(0, 120)}' is not the repository of this account, ${own.ref}.`,
    };
  }
  return own;
}

/** The ref of a branch of the repository, as the account's items carry it. */
export function branchRefOf(target: RepoTarget, branch: string): string {
  return qualifiedRef(target.ref, branch);
}

/** Whether the scope shows `branch` of the repository (the mission holds it, at the door). */
export function holdsBranch(scope: GithubScope, target: RepoTarget, branch: string): boolean {
  const ref = branchRefOf(target, branch);
  return scope.branches.some((r) => r.ref === ref);
}

/**
 * The repository's default branch, read off the branches shown (discovery marks it), or
 * the refusal naming the argument to give instead.
 */
export function defaultBranchOf(
  scope: GithubScope,
  target: RepoTarget,
  argument: string,
): string | Denied {
  const marked = scope.branches.find(
    (r) => r.metadata?.[DEFAULT_BRANCH_MARK] === true && r.ref.startsWith(`${target.ref}:`),
  );
  const name = marked?.ref.slice(target.ref.length + 1);
  if (name !== undefined && name !== '') return name;
  return {
    denied: `'${argument}' is omitted, so the call acts on the default branch of ${target.ref}, which this mission does not hold: name a branch it holds with '${argument}'.`,
  };
}

/** The refusal of a branch the call acts on outside the slices, when the mission does not hold it. */
export function branchNotHeld(target: RepoTarget, branch: string, what: string): Denied {
  return {
    denied: `${what} '${branch.slice(0, 120)}' of ${target.ref}, a branch this mission does not hold.`,
  };
}
