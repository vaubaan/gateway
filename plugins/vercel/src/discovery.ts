/**
 * Resource discovery of the `vercel` service: the team (the root), its projects and each
 * project's three environments.
 *
 * Spec : docs/spec/vaubaan-gateway.md §5; docs/spec/gateway-risk-model.md §2.3.
 * ADR  : docs/decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md.
 */

import {
  UpstreamAuthError,
  isList,
  isRecord,
  pathIdent,
  type AccountContext,
  type DiscoveredResources,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { VERCEL_ENVS } from './call.ts';
import { vercelAuth } from './credential.ts';
import { ENVIRONMENT_TYPE, PROJECT_TYPE, SERVICE_ID, TEAM_TYPE } from './identity.ts';
import { ENVIRONMENT_NAME, environmentRefOf } from './parts.ts';
import { callOf, HTTP_FORBIDDEN, rest, type VercelCall } from './vercel-call.ts';

/** Projects per page and pages walked by `discoverResources` (1 000 projects). */
export const DISCOVERY_PAGE_SIZE = 100;
export const DISCOVERY_MAX_PAGES = 10;

/**
 * Resources reachable with this credential : for a token scoped to one
 * project, that project alone (`GET /v9/projects/{id}`, its `accountId` kept
 * as `team_id`) ; otherwise one `Resource` per project of
 * the account's team, paged (`DISCOVERY_PAGE_SIZE` × `DISCOVERY_MAX_PAGES`).
 * The team is read first, which also validates the token. A token scoped to
 * some projects is refused every team-level read (403) : the team's name and
 * slug are then left out, and the project listing validates the token. SDK 6: the team
 * is the root, listed first; each project under it, and its three environments
 * (production, preview, development) under the project. `metadata.environments`
 * names them; `parts` derives the one a call touches from its arguments.
 */
export async function discoverVercelResources(
  ctx: AccountContext,
): Promise<readonly Resource[] | DiscoveredResources> {
  const auth = vercelAuth(ctx.credential);
  const call = callOf(ctx, auth);
  if (auth.mode === 'project') return discoverOneProject(call, auth.projectId);
  const { teamId } = auth;

  const team = await readTeam(call, teamId);

  const projects: Project[] = [];
  let until: number | undefined;
  // Vercel still had a page after the last one walked: the list is cut, flagged `truncated`.
  let cut = false;
  for (let page = 0; page < DISCOVERY_MAX_PAGES; page++) {
    const query: Record<string, string> = { teamId, limit: String(DISCOVERY_PAGE_SIZE) };
    if (until !== undefined) query.until = String(until);
    const answer = await rest(call, 'GET', '/v10/projects', query, isProjectPage);
    const batch = isList(answer) ? answer : (answer.projects ?? []);
    projects.push(...batch);
    const next = isList(answer) ? null : (answer.pagination?.next ?? null);
    if (next === null || batch.length === 0) break;
    until = next;
    cut = page === DISCOVERY_MAX_PAGES - 1;
  }

  // A ref `parts` would refuse is of no use to a mission : say so at
  // account time instead of listing a resource no call can name.
  const unusable = projects.find((p) => pathIdent(p.id) === null);
  if (unusable) {
    throw new Error(
      `${SERVICE_ID}: project id ${JSON.stringify(unusable.id)} is not a path-safe identifier`,
    );
  }

  // SDK 6: the team first, the account's root; each project under it.
  const root: Resource = {
    service: SERVICE_ID,
    ref: teamId,
    displayName: team.name ?? team.slug ?? teamId,
    type: TEAM_TYPE,
  };
  const resources = [
    root,
    ...projects.flatMap((p) => [
      {
        service: SERVICE_ID,
        ref: p.id,
        displayName: p.name,
        type: PROJECT_TYPE,
        parent: teamId,
        metadata: {
          team_id: team.id ?? teamId,
          ...(team.slug ? { team_slug: team.slug } : {}),
          ...(team.name ? { team_name: team.name } : {}),
          framework: p.framework ?? null,
          /** The Vercel environment axis : resolved per call from `target`, not from an owner label. */
          environments: [...VERCEL_ENVS],
        },
      },
      ...environmentsOf(p.id),
    ]),
  ];
  return cut ? { resources, truncated: true } : resources;
}

/** The three environments of a project, under it (SDK 6, risk model §2.3). */
function environmentsOf(project: string): Resource[] {
  return VERCEL_ENVS.map((env) => ({
    service: SERVICE_ID,
    ref: environmentRefOf(project, env),
    displayName: ENVIRONMENT_NAME[env],
    type: ENVIRONMENT_TYPE,
    parent: project,
  }));
}

/**
 * The one project a project-scoped token opens, read without `teamId` (Vercel
 * infers the team from the token). Its `accountId` is kept as the resource's
 * `team_id`, for display : no request of this account names a team.
 */
/** The root of a project token's account when Vercel names no account for the project. */
export const UNNAMED_ACCOUNT_REF = 'account';

async function discoverOneProject(
  call: VercelCall,
  projectId: string,
): Promise<readonly Resource[]> {
  const answer = await rest(call, 'GET', `/v9/projects/${projectId}`, {}, isRecord);
  const team = pathIdent(answer.accountId);
  if (!isProject(answer) || answer.id !== projectId) {
    throw new Error(`${SERVICE_ID}: project ${projectId} did not answer as itself`);
  }
  // SDK 6: the account Vercel files the project under is the root.
  const root = team ?? UNNAMED_ACCOUNT_REF;
  const project: Resource = {
    service: SERVICE_ID,
    ref: answer.id,
    displayName: answer.name,
    type: PROJECT_TYPE,
    parent: root,
    metadata: {
      ...(team !== null ? { team_id: team } : {}),
      framework: answer.framework ?? null,
      environments: [...VERCEL_ENVS],
    },
  };
  return [
    { service: SERVICE_ID, ref: root, displayName: root, type: TEAM_TYPE },
    project,
    ...environmentsOf(project.ref),
  ];
}

/** What discovery keeps of the team ; each field only when Vercel gives it as a string. */
interface Team {
  readonly id?: string;
  readonly slug?: string;
  readonly name?: string;
}

/** The team, or nothing when the token may not read it (a token scoped to projects). */
async function readTeam(call: VercelCall, teamId: string): Promise<Team> {
  let answer: Readonly<Record<string, unknown>>;
  try {
    answer = await rest(call, 'GET', `/v2/teams/${encodeURIComponent(teamId)}`, {}, isRecord);
  } catch (e) {
    if (e instanceof UpstreamAuthError && e.upstreamStatus === HTTP_FORBIDDEN) return {};
    throw e;
  }
  const team: { id?: string; slug?: string; name?: string } = {};
  for (const field of ['id', 'slug', 'name'] as const) {
    const value = answer[field];
    if (typeof value === 'string') team[field] = value;
  }
  return team;
}

/** One project of `GET /v10/projects`, as discovery reads it. */
interface Project {
  readonly id: string;
  readonly name: string;
  readonly framework?: string | null;
}

function isProject(value: unknown): value is Project {
  if (!isRecord(value)) return false;
  const { id, name, framework } = value;
  return (
    typeof id === 'string' &&
    typeof name === 'string' &&
    (framework === undefined || framework === null || typeof framework === 'string')
  );
}

/** `GET /v10/projects` : a bare list, or `{ projects, pagination: { next } }`. */
type ProjectPage =
  | readonly Project[]
  | {
      readonly projects?: readonly Project[];
      readonly pagination?: { readonly next?: number | null };
    };

function isProjectPage(value: unknown): value is ProjectPage {
  if (isList(value)) return value.every(isProject);
  if (!isRecord(value)) return false;
  const { projects, pagination } = value;
  if (projects !== undefined && !(isList(projects) && projects.every(isProject))) return false;
  if (pagination === undefined) return true;
  if (!isRecord(pagination)) return false;
  const { next } = pagination;
  return next === undefined || next === null || typeof next === 'number';
}
