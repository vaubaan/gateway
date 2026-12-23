/**
 * Upstream calls of the `github-org` service : `execute` and `discoverResources`.
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis. Handbook :
 * docs/handbook/services/github-org.md.
 *
 * - The call is read by `readOrgCall` (`call.ts`), the reader `parts` uses too, told the
 *   account's organization : a repository of another owner never leaves. Requests are
 *   built field by field from the checked call.
 * - A secret's value leaves only sealed : the organization's public key is read
 *   (`GET …/actions/secrets/public-key`), the value sealed with it (`seal.ts`), and only
 *   the sealed box is sent. No answer, refusal or error of this module holds it ; GitHub
 *   returns no secret's value, and the listing answers names, reach and dates only.
 * - Every read a write needs (the secret or variable as it is, the repositories' ids,
 *   the public key) is made before the write : a decline sends nothing.
 */

import {
  UpstreamProtocolError,
  isList,
  isRecord,
  jsonResult,
  qualifiedRef,
  refusalResult,
  type AccountContext,
  type ExecuteContext,
  type McpToolResult,
  type DiscoveredResources,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { HTTP_FORBIDDEN } from './api.ts';
import { actionsName, isDenied, readOrgCall, type Kind, type OrgCall } from './call.ts';
import { accountOrgOf, githubSaid, statusOf } from './credential.ts';
import { SERVICE_ID, STORE } from './identity.ts';
import { ORGANIZATION_TYPE, SECRET_TYPE, VARIABLE_TYPE } from './parts.ts';
import { VISIBILITY_FIELD } from './resource-types.ts';
import { missingPermissionSentence } from './permissions.ts';
import {
  NO_REPOSITORY,
  currentReach,
  givenReach,
  reachAnswer,
  reachBody,
  repositoryIds,
  storeBase,
  visibilityOf,
  type GithubReach,
} from './reach.ts';
import { sealForGithub } from './seal.ts';
import { Decline, getOrNull, query, request } from './upstream.ts';

type CallOf<K extends OrgCall['kind']> = Extract<OrgCall, { kind: K }>;

export async function executeGithubOrg(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  const org = accountOrgOf(ctx);
  const call = readOrgCall(tool, args, org);
  if (isDenied(call)) return refusalResult(`${tool}: ${call.denied}`);
  try {
    return jsonResult(await dispatch(ctx, org, call));
  } catch (err) {
    if (err instanceof Decline) return refusalResult(`${tool}: ${err.sentence}`);
    if (
      statusOf(err) === HTTP_FORBIDDEN &&
      /not accessible by personal access token/i.test(githubSaid(err))
    ) {
      return refusalResult(missingPermissionSentence(tool, githubSaid(err)));
    }
    throw err;
  }
}

async function dispatch(ctx: AccountContext, org: string, call: OrgCall): Promise<unknown> {
  const base = storeBase(org, call.of);
  switch (call.kind) {
    case 'list':
      return list(ctx, base, call);
    case 'list-repositories': {
      const answer = await request(
        ctx,
        'GET',
        `${base}/${call.name}/repositories${query({ per_page: call.page.perPage, page: call.page.page })}`,
      );
      const repos = isRecord(answer) && isList(answer.repositories) ? answer.repositories : [];
      return {
        [call.of]: call.name,
        total_count: isRecord(answer) ? answer.total_count : undefined,
        repositories: repos.filter(isRecord).map((r) => r.full_name),
      };
    }
    case 'get-variable': {
      const found = await getOrNull(ctx, `${base}/${call.name}`);
      if (found === null) throw new Decline(`${org} has no variable ${call.name}.`);
      return variableOf(found);
    }
    case 'set':
      return call.of === 'secret'
        ? setSecret(ctx, org, base, call)
        : setVariable(ctx, org, base, call);
    case 'set-repositories':
      return setRepositories(ctx, org, base, call);
    case 'delete':
      await request(ctx, 'DELETE', `${base}/${call.name}`);
      return { done: 'deleted', [call.of]: call.name };
  }
}

async function list(ctx: AccountContext, base: string, call: CallOf<'list'>): Promise<unknown> {
  const answer = await request(
    ctx,
    'GET',
    `${base}${query({ per_page: call.page.perPage, page: call.page.page })}`,
  );
  const key = call.of === 'secret' ? 'secrets' : 'variables';
  const items = isRecord(answer) && isList(answer[key]) ? answer[key] : [];
  return {
    total_count: isRecord(answer) ? answer.total_count : undefined,
    // A secret : its name, reach and dates — GitHub returns no value, and none is asked.
    [key]: items.filter(isRecord).map(call.of === 'secret' ? secretOf : variableOf),
  };
}

function secretOf(s: Record<string, unknown>): Record<string, unknown> {
  return {
    name: s.name,
    visibility: s.visibility,
    created_at: s.created_at,
    updated_at: s.updated_at,
  };
}

function variableOf(v: Record<string, unknown>): Record<string, unknown> {
  return {
    name: v.name,
    value: v.value,
    visibility: v.visibility,
    created_at: v.created_at,
    updated_at: v.updated_at,
  };
}

/** The reach to send : the one given, the one it has, or none for a new one. */
async function reachToSend(
  ctx: AccountContext,
  org: string,
  call: CallOf<'set'>,
  existing: Record<string, unknown> | null,
): Promise<GithubReach> {
  if (call.reach !== undefined) return givenReach(ctx, org, call.reach);
  if (existing === null) return NO_REPOSITORY;
  return currentReach(ctx, org, call.of, call.name, existing);
}

/** Reads the secret as it is and the public key, seals the value, sends only the sealed box. */
async function setSecret(
  ctx: AccountContext,
  org: string,
  base: string,
  call: CallOf<'set'>,
): Promise<unknown> {
  const existing = await getOrNull(ctx, `${base}/${call.name}`);
  const reach = await reachToSend(ctx, org, call, existing);
  const key = await request(ctx, 'GET', `${base}/public-key`);
  if (!isRecord(key) || typeof key.key !== 'string' || typeof key.key_id !== 'string') {
    throw new UpstreamProtocolError(
      `${SERVICE_ID}: GitHub gave no public key for the organization's secrets; nothing sent.`,
    );
  }
  const sealed = await sealForGithub(call.value, key.key);
  await request(ctx, 'PUT', `${base}/${call.name}`, {
    encrypted_value: sealed,
    key_id: key.key_id,
    ...reachBody(reach),
  });
  return {
    done: existing === null ? 'created' : 'updated',
    secret: call.name,
    ...reachAnswer(reach),
    next: `Workflows of the repositories that read it use \${{ secrets.${call.name} }}; GitHub never shows its value again.`,
  };
}

/** Updates the variable in place (its reach only when given), or creates it. */
async function setVariable(
  ctx: AccountContext,
  org: string,
  base: string,
  call: CallOf<'set'>,
): Promise<unknown> {
  const existing = await getOrNull(ctx, `${base}/${call.name}`);
  if (existing !== null) {
    const reach = call.reach === undefined ? undefined : await givenReach(ctx, org, call.reach);
    await request(ctx, 'PATCH', `${base}/${call.name}`, {
      value: call.value,
      ...(reach === undefined ? {} : reachBody(reach)),
    });
    return {
      done: 'updated',
      variable: call.name,
      ...(reach === undefined ? { visibility: visibilityOf(existing) } : reachAnswer(reach)),
    };
  }
  const reach = call.reach === undefined ? NO_REPOSITORY : await givenReach(ctx, org, call.reach);
  await request(ctx, 'POST', base, { name: call.name, value: call.value, ...reachBody(reach) });
  return { done: 'created', variable: call.name, ...reachAnswer(reach) };
}

/** Names the repositories that read one whose reach is `selected` ; declines otherwise. */
async function setRepositories(
  ctx: AccountContext,
  org: string,
  base: string,
  call: CallOf<'set-repositories'>,
): Promise<unknown> {
  const existing = await getOrNull(ctx, `${base}/${call.name}`);
  if (existing === null)
    throw new Decline(`${org} has no ${call.of} ${call.name}. Nothing was changed.`);
  const visibility = visibilityOf(existing);
  if (visibility !== 'selected') {
    const setter = call.of === 'secret' ? 'set_secret, with its value' : 'set_variable';
    throw new Decline(
      `${call.name} is read by ${visibility === 'all' ? 'every repository' : 'every private repository'} of ${org}, not by named ones: to name them, call ${setter} and visibility 'selected'. Nothing was changed.`,
    );
  }
  const ids = await repositoryIds(ctx, org, call.repositories);
  await request(ctx, 'PUT', `${base}/${call.name}/repositories`, { selected_repository_ids: ids });
  return {
    done: 'updated',
    [call.of]: call.name,
    visibility: 'selected',
    repositories: call.repositories.map((r) => r.full),
  };
}

// ─── discovery ─────────────────────────────────────────────────────────────

/**
 * Pages read per store at discovery : 1000 secrets, 1020 variables. A store whose last page
 * read is full may hold more: the list is then flagged as cut.
 */
const DISCOVERY = {
  secret: { size: 100, pages: 10 },
  variable: { size: 30, pages: 34 },
} as const;

/**
 * Resources of the account : every secret and variable of its organization, each in its
 * store (`secrets:DEPLOY_KEY`, `variables:REGION`), named by its name, its `visibility` in
 * its metadata. A name the reader of the calls would refuse is left out, and said. A store
 * the page limit stopped on a full page makes the list `truncated`: the host then marks no
 * secret or variable it did not see as gone.
 */
export async function discoverGithubOrgResources(
  ctx: AccountContext,
): Promise<readonly Resource[] | DiscoveredResources> {
  const org = accountOrgOf(ctx);
  // SDK 6: the root first, the organization itself; each secret and variable under it.
  const out: Resource[] = [
    { service: SERVICE_ID, ref: org, displayName: org, type: ORGANIZATION_TYPE },
  ];
  let cut = false;
  for (const of of ['secret', 'variable'] as const) {
    const key = of === 'secret' ? 'secrets' : 'variables';
    const { size, pages } = DISCOVERY[of];
    for (let page = 1; page <= pages; page++) {
      const answer = await request(
        ctx,
        'GET',
        `${storeBase(org, of)}${query({ per_page: size, page })}`,
      );
      if (!isRecord(answer) || !isList(answer[key])) {
        throw new UpstreamProtocolError(`${SERVICE_ID} GET ${key}: unexpected answer`);
      }
      const items = answer[key];
      for (const item of items) {
        const resource = resourceOf(of, item, org);
        if (resource !== null) out.push(resource);
        else
          ctx.logger?.warn(`${SERVICE_ID}: an item left out, its name is not one GitHub takes`, {
            kind: of,
          });
      }
      if (items.length < size) break;
      if (page === pages) cut = true;
    }
  }
  return cut ? { resources: out, truncated: true } : out;
}

function resourceOf(of: Kind, item: unknown, org: string): Resource | null {
  if (!isRecord(item)) return null;
  const name = actionsName(item.name);
  if (name === null) return null;
  const visibility = visibilityOf(item);
  return {
    service: SERVICE_ID,
    ref: qualifiedRef(of === 'secret' ? STORE.secrets : STORE.variables, name),
    displayName: name,
    level: of,
    type: of === 'secret' ? SECRET_TYPE : VARIABLE_TYPE,
    parent: org,
    ...(visibility === null ? {} : { fields: { [VISIBILITY_FIELD]: visibility } }),
    metadata: {
      kind: of,
      visibility,
    },
  };
}
