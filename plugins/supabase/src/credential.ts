/**
 * Credential of the `supabase` service : a personal access token for the
 * Management API, pasted by hand (`api-key` kind), the one way of connecting.
 *
 * Spec : docs/spec/vaubaan-gateway.md §0 "Account", §7.2 ; ADR
 *        one-place-to-authorize-services-token-first.
 *
 * Supabase documents two flavours (personal-access-tokens guide, read on
 * 2026-12-02) : a scoped token carries only the organisations, projects and
 * permissions chosen when it is created ; a classic one, marked Legacy in the
 * dashboard, carries the account's full access. Both are sent as
 * `Authorization: Bearer` to `https://api.supabase.com/v1`, so every tool runs
 * with either. The guide asks for Resource access › Project with the projects
 * the missions will use and the Full access preset (the missions narrow it) ;
 * a scoped token's permissions only narrow what the account's role already
 * allows. The permission names, their categories and the two access words are
 * the ones the token screen and the guide give ("Project settings" under
 * "Project", "Read only") ; Full access sets them all, so the connect page
 * lists them for reference, not to tick (read on 2026-12-10 with the
 * operator's screenshot of the "Generate token" screen).
 *
 * Checked at paste : `GET /v1/projects` (Projects (account-wide), Read only)
 * lists the projects the token reaches, which become the account's resources
 * at discovery ; a token that reaches none is refused, saying what to choose
 * at Supabase. `GET /v1/organizations` needs the Organizations permission,
 * which a token limited to chosen projects (Resource access › Project) may
 * lack : its 403 leaves the organisations unknown, and the projects name the
 * account (ADR one-place-to-authorize-services-token-first, amendment
 * 2026-12-02). Supabase exposes no "who am I" for a token in what was read,
 * and no expiry : the expiry is the one the person chose (Expires in).
 * Supabase documents no endpoint that deletes a personal access token :
 * removing an account says where to delete it.
 */

import {
  CredentialRefusal,
  expectCredentialKind,
  httpJson,
  isList,
  isRecord,
  isUpstreamAuthError,
  type ApiKeyCredentialSpec,
  type AccountContext,
  type CredentialCheck,
  type CredentialSecret,
  type UpstreamIo,
} from '@vaubaan/plugin-sdk';

import { SERVICE_ID, SUPABASE_API_BASE, TOOL } from './identity.ts';
import { SUPABASE_DATA_PLANE_TOOLS } from './tools.ts';

/** Name of the form field, and key of the secret, holding the token. */
export const SUPABASE_TOKEN_FIELD = 'access_token';

/** Where a person creates and deletes their access tokens. */
export const SUPABASE_TOKENS_PAGE = 'https://supabase.com/dashboard/account/tokens';

/** At most this many organisation or project names are kept as the token's account. */
const ACCOUNT_NAMES_SHOWN = 3;

/** The categories of Supabase's token page that hold the permissions the tools use, in its order. */
const PROJECT = 'Project';
const DATABASE = 'Database';
const APPLICATION_SERVICES = 'Application services';
const INFRASTRUCTURE_AND_DELIVERY = 'Infrastructure and delivery';
const ACCOUNT_AND_ORGANIZATION = 'Account and organization';

export const supabaseCredential: ApiKeyCredentialSpec = {
  kind: 'api-key',
  label: 'personal access token',
  fields: [
    {
      name: SUPABASE_TOKEN_FIELD,
      label: 'Personal access token',
      secret: true,
      pattern: '^sbp_[A-Za-z0-9_]{16,200}$',
      placeholder: 'sbp_…',
      help: 'A token limited to the projects the agents will use, with Full access.',
    },
  ],
  createUrl: SUPABASE_TOKENS_PAGE,
  guide: {
    steps: [
      { do: 'Sign in to Supabase as the account the agents will act as.' },
      {
        do: 'Open the page and generate a new token.',
        path: ['Account preferences', 'Access Tokens'],
        url: SUPABASE_TOKENS_PAGE,
      },
      {
        do: 'Name the token and choose about 90 days rather than the 7 Supabase recommends: the token stays encrypted here, no agent sees it, and each expiry stops the missions until you reconnect.',
        path: ['Expires in'],
      },
      {
        do: 'Choose Project, then the organization and the projects the agents will use.',
        path: ['Resource access', 'Project'],
      },
      {
        do: 'Choose Full access: it sets every permission, and each mission narrows what the agents may do.',
        path: ['Permissions', 'Preset', 'Full access'],
      },
      {
        do: 'Open Review access, check the organization and the projects, then generate the token.',
        path: ['Review access'],
      },
      { do: 'Copy the token and paste it here. Supabase shows it once.' },
    ],
    preset: 'Full access',
    accessWords: { read: 'Read only', readWrite: 'Read and write' },
    // Supabase's categories and their order (personal-access-tokens guide, read on 2026-12-10).
    permissions: [
      { name: 'Project settings', access: 'read', tools: [TOOL.getProject], category: PROJECT },
      { name: 'Advisors', access: 'read', tools: [TOOL.getAdvisors], category: PROJECT },
      {
        name: 'Database',
        // `write_sql` runs on the writable query endpoint (`POST /database/query`).
        access: 'read-write',
        tools: [TOOL.listTables, TOOL.listMigrations, TOOL.executeSql, TOOL.writeSql],
        category: DATABASE,
      },
      {
        name: 'Migrations',
        access: 'read-write',
        tools: [TOOL.applyMigration],
        category: DATABASE,
      },
      {
        name: 'API keys',
        access: 'read',
        tools: [TOOL.getAnonKey, ...SUPABASE_DATA_PLANE_TOOLS],
        category: APPLICATION_SERVICES,
      },
      {
        name: 'API key secrets',
        access: 'read',
        tools: [...SUPABASE_DATA_PLANE_TOOLS],
        category: APPLICATION_SERVICES,
      },
      {
        name: 'Auth config',
        access: 'read',
        tools: [
          TOOL.getAuthConfig,
          TOOL.listSsoProviders,
          TOOL.getSsoProvider,
          TOOL.listThirdPartyAuth,
          TOOL.getThirdPartyAuth,
        ],
        category: APPLICATION_SERVICES,
      },
      {
        name: 'Auth config',
        access: 'read-write',
        tools: [
          TOOL.updateAuthConfig,
          TOOL.createSsoProvider,
          TOOL.updateSsoProvider,
          TOOL.deleteSsoProvider,
          TOOL.createThirdPartyAuth,
          TOOL.deleteThirdPartyAuth,
        ],
        category: APPLICATION_SERVICES,
      },
      {
        name: 'Edge Functions',
        access: 'read',
        tools: [TOOL.listFunctions, TOOL.getFunction, TOOL.getFunctionBody],
        category: APPLICATION_SERVICES,
      },
      {
        name: 'Edge Functions',
        access: 'read-write',
        tools: [
          TOOL.createFunction,
          TOOL.updateFunction,
          TOOL.deleteFunction,
          TOOL.deployFunction,
          TOOL.createDeployLink,
        ],
        category: APPLICATION_SERVICES,
      },
      {
        name: 'Edge function secrets',
        access: 'read',
        tools: [TOOL.listFunctionSecrets],
        category: APPLICATION_SERVICES,
      },
      {
        name: 'Edge function secrets',
        access: 'read-write',
        tools: [TOOL.createFunctionSecrets, TOOL.deleteFunctionSecrets],
        category: APPLICATION_SERVICES,
      },
      // `GET /projects/{ref}/storage/buckets` : Storage, not Storage config.
      {
        name: 'Storage',
        access: 'read',
        tools: [TOOL.listBuckets],
        category: APPLICATION_SERVICES,
      },
      {
        name: 'Storage config',
        access: 'read',
        tools: [TOOL.getStorageConfig],
        category: APPLICATION_SERVICES,
      },
      {
        name: 'Storage config',
        access: 'read-write',
        tools: [TOOL.updateStorageConfig],
        category: APPLICATION_SERVICES,
      },
      // A preview branch is a development branch. Discovery lists the branches with it too.
      {
        name: 'Development branches',
        access: 'read',
        tools: [TOOL.listBranches, TOOL.getBranch],
        category: INFRASTRUCTURE_AND_DELIVERY,
      },
      {
        name: 'Development branches',
        access: 'read-write',
        tools: [TOOL.deleteBranch, TOOL.resetBranch],
        category: INFRASTRUCTURE_AND_DELIVERY,
      },
      // Discovery lists the projects with it ; `list_projects` answers what it found.
      {
        name: 'Projects (account-wide)',
        access: 'read',
        tools: [TOOL.listProjects],
        category: ACCOUNT_AND_ORGANIZATION,
      },
    ],
    reach: {
      what: 'Resource access',
      grant: 'Project: the projects the agents will use, with the Full access preset',
      why: 'This gateway gives an agent only the projects and permissions its mission names; a project left out of the token means editing it at Supabase.',
    },
    // Supabase exposes no expiry for a token in what was read: the person chose it (Expires in).
    expiry: { kind: 'person-types', recommendedDays: 90 },
    docsUrl: 'https://supabase.com/docs/guides/platform/personal-access-tokens',
  },
  verify: verifySupabaseToken,
};

/** The bearer of a Supabase account : the pasted personal access token. */
export function supabaseBearerOf(pluginId: string, credential: CredentialSecret): string {
  const token = expectCredentialKind(pluginId, credential, 'api-key').fields[SUPABASE_TOKEN_FIELD];
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error(`${SERVICE_ID}: the stored token has no '${SUPABASE_TOKEN_FIELD}' field`);
  }
  return token;
}

/** The refusal of a token that may not list projects, or lists none : what to choose at Supabase. */
const REACHES_NO_PROJECT =
  'this token reaches no project. At Supabase, choose the projects the agents will use under Resource access, and Projects (account-wide) at Read only.';

/**
 * The account the token opens, named after the organisations it reaches, else
 * after its projects. A 401 is a rejected token (`UpstreamAuthError`) ; a 403
 * on the projects, or no project listed, is a `CredentialRefusal` that says
 * what to choose ; any other failure is Supabase's, typed by `httpJson`, and
 * so is an answer that is not a list.
 */
export async function verifySupabaseToken(ctx: AccountContext): Promise<CredentialCheck> {
  const token = supabaseBearerOf(SERVICE_ID, ctx.credential);
  const [projects, organizations] = await Promise.all([
    supabaseList(ctx, token, '/projects').catch((error: unknown) => {
      if (isUpstreamAuthError(error) && error.upstreamStatus === 403) {
        throw new CredentialRefusal(REACHES_NO_PROJECT, 403);
      }
      throw error;
    }),
    supabaseOrganizations(ctx, token),
  ]);
  // A project without a ref names nothing a mission could reach.
  const reached = projects.flatMap((project) => {
    const ref = project.ref ?? project.id;
    if (typeof ref !== 'string' || ref.length === 0) return [];
    return [typeof project.name === 'string' && project.name.length > 0 ? project.name : ref];
  });
  if (reached.length === 0) throw new CredentialRefusal(REACHES_NO_PROJECT, 403);
  // An organisation without a name names nothing : it is left out of the account.
  const orgNames = (organizations ?? []).flatMap((org) =>
    typeof org.name === 'string' ? [org.name] : [],
  );
  const [onlyOrg] = organizations?.length === 1 ? orgNames : [];
  return {
    account: namesShown(orgNames.length > 0 ? orgNames : reached),
    expiresAt: null,
    // The account's top level, when the token reaches one organisation, and it has a name.
    ...(onlyOrg === undefined ? {} : { top: { word: 'organization', name: onlyOrg } }),
  };
}

/**
 * The organisations the token may read, or `null` when Supabase answers 403 :
 * a token without the Organizations permission (one limited to chosen
 * projects) still reaches its projects. A 401, or any other failure, is
 * thrown as it is.
 */
export async function supabaseOrganizations(
  io: UpstreamIo,
  token: string,
): Promise<readonly Readonly<Record<string, unknown>>[] | null> {
  try {
    return await supabaseList(io, token, '/organizations');
  } catch (error) {
    if (isUpstreamAuthError(error) && error.upstreamStatus === 403) return null;
    throw error;
  }
}

/** One Management API listing, each entry an object ; anything else is an `UpstreamProtocolError`. */
function supabaseList(
  io: UpstreamIo,
  token: string,
  path: string,
): Promise<readonly Readonly<Record<string, unknown>>[]> {
  return httpJson(
    io,
    { url: `${SUPABASE_API_BASE}${path}`, headers: { authorization: `Bearer ${token}` } },
    (value: unknown): value is readonly Readonly<Record<string, unknown>>[] =>
      isList(value) && value.every(isRecord),
  );
}

/** At most `ACCOUNT_NAMES_SHOWN` names, then how many more. */
function namesShown(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  const shown = names.slice(0, ACCOUNT_NAMES_SHOWN).join(', ');
  const more =
    names.length > ACCOUNT_NAMES_SHOWN ? ` and ${names.length - ACCOUNT_NAMES_SHOWN} more` : '';
  return `${shown}${more}`;
}
