/**
 * Which repositories read an organization secret or variable, at GitHub : the reach a
 * call gives turned into what GitHub takes (`visibility`, `selected_repository_ids`),
 * and the reach one already has, kept when a call gives none.
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis. Handbook :
 * docs/handbook/services/github-org.md ("Reach").
 *
 * A repository is named `owner/name` (checked against the organization by `call.ts`) and
 * looked up with `GET /repos/{owner}/{name}` (repository permission Metadata, read) for
 * its id, before anything is written : one GitHub does not show, or whose owner is not
 * the organization, declines the call, and nothing is sent.
 */

import { isList, isRecord, type AccountContext } from '@vaubaan/plugin-sdk';

import { HTTP_NOT_FOUND } from './api.ts';
import {
  notInOrganization,
  type Kind,
  type Reach,
  type RepoName,
  type Visibility,
} from './call.ts';
import { statusOf } from './credential.ts';
import { Decline, query, request } from './upstream.ts';

/** What a write sends about who reads it. */
export interface GithubReach {
  readonly visibility: Visibility;
  /** Only with `selected` : the repositories' ids, and their names for the answer. */
  readonly ids?: readonly number[];
  readonly names?: readonly string[];
}

/** Pages of a secret's or variable's repositories read to keep its reach ; 100 each. */
const MAX_REACH_PAGES = 10;
const REACH_PAGE_SIZE = 100;

/** `/orgs/{org}/actions/<store>` : where the organization keeps one kind. */
export function storeBase(org: string, of: Kind): string {
  return `/orgs/${encodeURIComponent(org)}/actions/${of === 'secret' ? 'secrets' : 'variables'}`;
}

/** The id of each repository, in the order named ; declines on the first GitHub does not show. */
export async function repositoryIds(
  ctx: AccountContext,
  org: string,
  repositories: readonly RepoName[],
): Promise<number[]> {
  const ids: number[] = [];
  for (const repo of repositories) {
    let found: unknown;
    try {
      found = await request(
        ctx,
        'GET',
        `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`,
      );
    } catch (err) {
      if (statusOf(err) !== HTTP_NOT_FOUND) throw err;
      throw new Decline(
        `repository '${repo.full}' was not found in ${org}: check its name, and that the token's Repository access is All repositories. Nothing was changed.`,
      );
    }
    const owner = isRecord(found) && isRecord(found.owner) ? found.owner.login : null;
    const id = isRecord(found) ? found.id : null;
    if (typeof owner !== 'string' || owner.toLowerCase() !== org.toLowerCase()) {
      throw new Decline(`${notInOrganization(repo.full, org)}. Nothing was changed.`);
    }
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) {
      throw new Decline(
        `GitHub gave no id for the repository '${repo.full}'. Nothing was changed.`,
      );
    }
    ids.push(id);
  }
  return ids;
}

/** The reach a call gives, as GitHub takes it. */
export async function givenReach(
  ctx: AccountContext,
  org: string,
  reach: Reach,
): Promise<GithubReach> {
  if (reach.visibility !== 'selected') return { visibility: reach.visibility };
  return {
    visibility: 'selected',
    ids: await repositoryIds(ctx, org, reach.repositories),
    names: reach.repositories.map((r) => r.full),
  };
}

/** A reach as GitHub answers it (`all`, `private`, `selected`), or `null`. */
export function visibilityOf(record: Record<string, unknown>): Visibility | null {
  const v = record.visibility;
  return v === 'all' || v === 'private' || v === 'selected' ? v : null;
}

/**
 * The reach an existing secret or variable has, to send again unchanged : its
 * visibility, and with `selected` the ids of the repositories that read it now.
 */
export async function currentReach(
  ctx: AccountContext,
  org: string,
  of: Kind,
  name: string,
  existing: Record<string, unknown>,
): Promise<GithubReach> {
  const visibility = visibilityOf(existing);
  if (visibility === null) {
    throw new Decline(`GitHub did not say which repositories read ${name}; nothing was changed.`);
  }
  if (visibility !== 'selected') return { visibility };
  const ids: number[] = [];
  for (let page = 1; page <= MAX_REACH_PAGES; page++) {
    const answer = await request(
      ctx,
      'GET',
      `${storeBase(org, of)}/${name}/repositories${query({ per_page: REACH_PAGE_SIZE, page })}`,
    );
    const repos = isRecord(answer) && isList(answer.repositories) ? answer.repositories : [];
    for (const repo of repos) {
      if (isRecord(repo) && typeof repo.id === 'number') ids.push(repo.id);
    }
    if (repos.length < REACH_PAGE_SIZE) return { visibility, ids };
  }
  throw new Decline(
    `${name} is read by more than ${MAX_REACH_PAGES * REACH_PAGE_SIZE} repositories; give its reach with the call. Nothing was changed.`,
  );
}

/** The body fields of a reach : `visibility`, and the ids with `selected`. */
export function reachBody(reach: GithubReach): Record<string, unknown> {
  return reach.visibility === 'selected'
    ? { visibility: 'selected', selected_repository_ids: reach.ids ?? [] }
    : { visibility: reach.visibility };
}

/** A new secret or variable given no reach : read by no repository. */
export const NO_REPOSITORY: GithubReach = { visibility: 'selected', ids: [], names: [] };

/** Which repositories read it, for an answer : the visibility, and the names when known. */
export function reachAnswer(reach: GithubReach): Record<string, unknown> {
  return reach.names === undefined
    ? { visibility: reach.visibility }
    : { visibility: reach.visibility, repositories: reach.names };
}
