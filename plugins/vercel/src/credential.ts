/**
 * Credential of the `vercel` service : an access token, and either the team
 * it acts for or the one project it is scoped to.
 *
 * ADR : one-place-to-authorize-services-token-first (amended 2026-10-31 :
 *       grant wide at the service, the mission narrows ; amended 2026-11-11 :
 *       a token scoped to one project is accepted too ; amended 2026-11-14 :
 *       the narrowest key that fits the missions first, so "One project" is
 *       listed, and checked, before "Team" ; amended 2026-12-01 : "Team"
 *       also takes a token limited to chosen projects of the team).
 *
 * Read through Context7 on 2026-10-31 and 2026-11-11 (Vercel docs "Access
 * tokens", REST API reference) : a token is made on the Account Tokens page
 * with a Scope (Full Account, a team with All Projects, or one project of a
 * team) and an expiration ; `GET /v5/user/tokens/current` describes the
 * token, its `expiresAt` included ; `GET /v2/teams/{teamId}` names a team ;
 * `GET /v9/projects/{idOrName}` names a project and its `accountId`. "Team-
 * and project-scoped tokens do not require the teamId query parameter [...]
 * Vercel infers the team and project from the token's scope" ; a project-
 * scoped token is denied user-level resources, team-level resources and
 * other projects. The token screen moved since (reported 2026-12-01, not yet
 * read on the screen itself) : a token may be limited to several chosen
 * projects of a team, and permission presets are offered, Full access among
 * them ; the guide asks for Full access, the mission narrows each call.
 *
 * Two alternatives on the connect form (`CredentialAlternative`), the
 * narrowest first : `project` asks the Project ID, `team` the Team ID. The host keeps only the chosen
 * one's field, so the mode is read from which field is there
 * (`vercelAuth`) : an account made before the alternatives holds
 * `team_id` and stays a team account, without migration. Under "Team", a
 * token limited to chosen projects of the team is denied the team itself
 * (403) : the account is then the projects it reaches.
 */

import {
  CredentialRefusal,
  UpstreamAuthError,
  UpstreamHttpError,
  expectCredentialKind,
  httpJson,
  isList,
  isRecord,
  type ApiKeyCredentialSpec,
  type AccountContext,
  type CredentialCheck,
  type CredentialSecret,
} from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL, VERCEL_API_BASE } from './identity.ts';

/** Where a person creates and deletes their access tokens. */
export const VERCEL_TOKENS_URL = 'https://vercel.com/account/tokens';

/** Vercel team ids are `team_` followed by an alphanumeric id. */
export const VERCEL_TEAM_ID_PATTERN = '^team_[A-Za-z0-9]+$';

/** Vercel project ids are `prj_` followed by an alphanumeric id. */
export const VERCEL_PROJECT_ID_PATTERN = '^prj_[A-Za-z0-9]+$';

/** Field names of the form, which `vercelAuth` reads back. */
const FIELD = { token: 'token', teamId: 'team_id', projectId: 'project_id' } as const;

const NAME_AND_TOKEN_STEP =
  'Open the page and name the token; make sure the scope selector at the top left shows your personal account.';

/** Where the token is made, in Vercel's own labels. */
const TOKENS_PATH = ['Account Settings', 'Tokens'] as const;

export const vercelCredential: ApiKeyCredentialSpec = {
  kind: 'api-key',
  label: 'access token',
  createUrl: VERCEL_TOKENS_URL,
  fields: [
    {
      name: FIELD.token,
      label: 'Access token',
      secret: true,
      placeholder: 'vcp_…',
    },
    {
      name: FIELD.teamId,
      label: 'Team ID',
      secret: false,
      placeholder: 'team_…',
      pattern: VERCEL_TEAM_ID_PATTERN,
      help: 'Team Settings, General, Team ID. Every call through this account acts for this team, and a token can reach several.',
    },
    {
      name: FIELD.projectId,
      label: 'Project ID',
      secret: false,
      placeholder: 'prj_…',
      pattern: VERCEL_PROJECT_ID_PATTERN,
      help: 'Project Settings, General, Project ID. Every call through this account acts on this one project.',
    },
  ],
  alternatives: [
    {
      id: 'project',
      label: 'One project',
      help: 'A token scoped to one project: the account reaches that project only. One account per project.',
      fields: [FIELD.projectId],
      steps: [
        {
          do: 'Open the project on Vercel and copy the Project ID (prj_…).',
          path: ['Settings', 'General', 'Project ID'],
        },
        { do: NAME_AND_TOKEN_STEP, path: TOKENS_PATH, url: VERCEL_TOKENS_URL },
        { do: "Choose the team that owns the project as the token's scope, then that project." },
      ],
    },
    {
      id: 'team',
      label: 'Team',
      help: 'Every project of the team, or the projects the token is limited to; each mission names the ones it reaches, and every one depends on this key.',
      fields: [FIELD.teamId],
      steps: [
        {
          do: 'Open the team on Vercel and copy the Team ID (team_…).',
          path: ['Settings', 'General', 'Team ID'],
        },
        { do: NAME_AND_TOKEN_STEP, path: TOKENS_PATH, url: VERCEL_TOKENS_URL },
        {
          do: "Choose the team as the token's scope, then All Projects or the projects the agents will use.",
        },
      ],
    },
  ],
  guide: {
    steps: [
      {
        do: 'Choose the Full access permissions: each mission narrows what the account may do, call by call.',
      },
      { do: 'Choose an expiration and create the token.' },
      { do: 'Copy the token and paste it here with the ID. Vercel shows it once.' },
    ],
    reach: {
      what: 'Scope',
      grant: 'One project, or the team (all of its projects or the ones chosen), with Full access',
      why: 'A key per project keeps a leak or a mistake inside that project; one key for everything makes every mission depend on it. Choose the team when your missions span its projects.',
    },
    // Vercel's token screen offers permission presets: Full access opens every tool, and
    // the mission narrows. Its exact labels are not written here until read on the screen.
    permissions: [{ name: 'Full access', access: 'read-write', tools: Object.values(TOOL) }],
    expiry: { kind: 'service-reports' },
    docsUrl: 'https://vercel.com/docs/accounts/access-tokens',
  },
  verify: verifyVercelToken,
};

/**
 * What every call needs, narrowed from the decrypted secret : the token, and
 * the team it acts for or the one project it is scoped to.
 */
export type VercelAuth =
  | { readonly mode: 'team'; readonly token: string; readonly teamId: string }
  | { readonly mode: 'project'; readonly token: string; readonly projectId: string };

/**
 * Narrow the secret the host hands the plugin. The mode is the field that is
 * there : `team_id` (every account made before 2026-11-11 too) or
 * `project_id`. Throws `CredentialKindMismatch` on the wrong kind and a plain
 * `Error` when the token is missing, when neither or both ids are there, or
 * when one is malformed — all host bugs, not service errors, so none is an
 * `UpstreamAuthError`.
 */
export function vercelAuth(secret: CredentialSecret): VercelAuth {
  const apiKey = expectCredentialKind(SERVICE_ID, secret, 'api-key');
  const token = apiKey.fields[FIELD.token];
  const teamId = apiKey.fields[FIELD.teamId];
  const projectId = apiKey.fields[FIELD.projectId];
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error("vercel credential: field 'token' is missing");
  }
  const hasTeam = typeof teamId === 'string' && teamId.length > 0;
  const hasProject = typeof projectId === 'string' && projectId.length > 0;
  if (hasTeam === hasProject) {
    throw new Error("vercel credential: expected exactly one of 'team_id' and 'project_id'");
  }
  if (hasTeam) {
    if (!new RegExp(VERCEL_TEAM_ID_PATTERN).test(teamId)) {
      throw new Error("vercel credential: field 'team_id' is not a 'team_…' id");
    }
    return { mode: 'team', token, teamId };
  }
  if (!new RegExp(VERCEL_PROJECT_ID_PATTERN).test(projectId!)) {
    throw new Error("vercel credential: field 'project_id' is not a 'prj_…' id");
  }
  return { mode: 'project', token, projectId: projectId! };
}

/**
 * What the form names, which the token must open, and the token's expiry
 * (`GET /v5/user/tokens/current`). A token that is not over the full account
 * is denied user-level resources, and Vercel says so with `404 Token not
 * found` (seen 2026-11-19), not a 403 : the expiry is then unknown, never a
 * refusal. Team mode : the expiry, then the team (`GET /v2/teams/{teamId}`) ;
 * a token limited to chosen projects of the team is denied the team (403),
 * and the account is then the projects it reaches (`GET /v10/projects`). Project
 * mode : the project first (`GET /v9/projects/{projectId}`, without `teamId` :
 * Vercel infers it from the token), then the expiry. A refusal says what to
 * change, without the service's name : the host writes it in front.
 */
export async function verifyVercelToken(ctx: AccountContext): Promise<CredentialCheck> {
  const auth = vercelAuth(ctx.credential);
  if (auth.mode === 'team') {
    const current = await currentToken(ctx, auth.token);
    return { account: await teamAccount(ctx, auth), expiresAt: expiryOf(current) };
  }
  const account = await projectAccount(ctx, auth);
  return { account, expiresAt: expiryOf(await currentToken(ctx, auth.token)) };
}

/** `GET /v5/user/tokens/current`, or `undefined` when Vercel will not describe a scoped token (404). */
async function currentToken(
  ctx: AccountContext,
  token: string,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  try {
    return await vercelGet(ctx, token, '/v5/user/tokens/current');
  } catch (err) {
    if (isNotFound(err)) return undefined;
    throw err;
  }
}

function expiryOf(current: Readonly<Record<string, unknown>> | undefined): string | null {
  const expiresAt = current && isRecord(current.token) ? current.token.expiresAt : undefined;
  return typeof expiresAt === 'number' ? new Date(expiresAt).toISOString() : null;
}

async function teamAccount(
  ctx: AccountContext,
  auth: Extract<VercelAuth, { mode: 'team' }>,
): Promise<string> {
  let team: Readonly<Record<string, unknown>>;
  try {
    team = await vercelGet(ctx, auth.token, `/v2/teams/${encodeURIComponent(auth.teamId)}`);
  } catch (err) {
    // A token limited to chosen projects of the team is denied the team itself.
    if (isForbidden(err)) return projectsAccount(ctx, auth);
    if (isNotFound(err)) {
      throw new CredentialRefusal(
        `no team with the ID ${auth.teamId}. Copy it from Team Settings, General, Team ID.`,
      );
    }
    throw err;
  }
  return `the ${firstName(team.name, team.slug) ?? auth.teamId} team`;
}

/** At most this many project names are kept as the account of a token limited to projects. */
const PROJECT_NAMES_SHOWN = 3;

/** Projects read to name the account : the first page of the listing. */
const PROJECTS_READ_AT_PASTE = 100;

/**
 * The projects of the team a token limited to chosen projects reaches
 * (`GET /v10/projects?teamId=`, its first page), as the account. A token that
 * reaches none of them is refused : it opens nothing a mission could use.
 */
async function projectsAccount(
  ctx: AccountContext,
  auth: Extract<VercelAuth, { mode: 'team' }>,
): Promise<string> {
  const reachesNothing = new CredentialRefusal(
    `this token opens no project of the team ${auth.teamId}. Check the Team ID, and limit the token to that team, then to All Projects or to the projects the agents will use.`,
  );
  let names: string[];
  try {
    const answer = await httpJson(
      ctx,
      {
        url: `${VERCEL_API_BASE}/v10/projects?teamId=${encodeURIComponent(auth.teamId)}&limit=${PROJECTS_READ_AT_PASTE}`,
        headers: { authorization: `Bearer ${auth.token}` },
      },
      isProjectListing,
    );
    names = projectNames(answer);
  } catch (err) {
    if (isForbidden(err) || isNotFound(err)) throw reachesNothing;
    throw err;
  }
  if (names.length === 0) throw reachesNothing;
  const shown = names.slice(0, PROJECT_NAMES_SHOWN);
  const rest = names.length - shown.length;
  const listed =
    rest > 0
      ? `${shown.join(', ')} and ${rest} more`
      : shown.length > 1
        ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
        : shown.join('');
  return `the ${listed} ${names.length === 1 ? 'project' : 'projects'}`;
}

/** `GET /v10/projects` : a bare list, or `{ projects, pagination }`. */
function isProjectListing(value: unknown): value is readonly unknown[] | Record<string, unknown> {
  return (
    isList(value) || (isRecord(value) && (value.projects === undefined || isList(value.projects)))
  );
}

function projectNames(answer: readonly unknown[] | Record<string, unknown>): string[] {
  const projects = isList(answer) ? answer : isList(answer.projects) ? answer.projects : [];
  return projects.flatMap((p) => {
    const name = isRecord(p) ? firstName(p.name, p.id) : undefined;
    return name === undefined ? [] : [name];
  });
}

async function projectAccount(
  ctx: AccountContext,
  auth: Extract<VercelAuth, { mode: 'project' }>,
): Promise<string> {
  let project: Readonly<Record<string, unknown>>;
  try {
    project = await vercelGet(
      ctx,
      auth.token,
      `/v9/projects/${encodeURIComponent(auth.projectId)}`,
    );
  } catch (err) {
    if (isForbidden(err) || isNotFound(err)) {
      throw new CredentialRefusal(
        `this token does not open the project ${auth.projectId}. Check the Project ID, and under Scope choose the team that owns it, then that project.`,
      );
    }
    throw err;
  }
  return `the ${firstName(project.name) ?? auth.projectId} project`;
}

function firstName(...values: unknown[]): string | undefined {
  return values.find((v): v is string => typeof v === 'string' && v !== '');
}

const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

function isForbidden(err: unknown): boolean {
  return err instanceof UpstreamAuthError && err.upstreamStatus === HTTP_FORBIDDEN;
}

function isNotFound(err: unknown): boolean {
  return err instanceof UpstreamHttpError && err.status === HTTP_NOT_FOUND;
}

/** One GET of the REST API ; every answer it reads is an object, its fields read one by one. */
async function vercelGet(
  ctx: AccountContext,
  token: string,
  path: string,
): Promise<Readonly<Record<string, unknown>>> {
  return httpJson(
    ctx,
    { url: `${VERCEL_API_BASE}${path}`, headers: { authorization: `Bearer ${token}` } },
    isRecord,
  );
}
