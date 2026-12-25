/**
 * Launcher of an ephemeral gateway instance for the browser tests (spec §10
 * "integration on an ephemeral instance with embedded store and simulated
 * IdP"). One process:
 *
 *   - the real composition root, built here with the `:memory:` store, the
 *     plugins the image ships, the in-process `FakeIdp` as the relying
 *     party's `fetch` and a mocked GitHub as `RootDeps.serviceFetch`, and
 *     published on `globalThis` exactly as production does;
 *   - the server that ships: the standalone `server.js` of the build
 *     (`.next/standalone/apps/gateway/server.js`), started in this process
 *     the way `deploy/docker/Dockerfile` starts it — the static assets and
 *     `public/` copied beside it, `PORT` and `HOSTNAME` in the environment.
 *     It is not wrapped: it owns the app's port, and its `getRoot()` returns
 *     the promise already on `globalThis`. A file the build failed to trace
 *     into the standalone tree therefore fails the suite;
 *   - nothing of its own between a request and the root: the executor's calls
 *     of every spec arrive over HTTP on `/mcp` and run through
 *     `root.execution` (the door, the pipeline, `root.budget`), exactly as an
 *     agent's do;
 *   - Ada's accounts seeded straight through the repositories, her GitHub
 *     one carrying a token of the mocked GitHub;
 *   - control endpoints under `/__e2e`, which exist only in this file and
 *     listen on a port of their own, the one after the app's (`controlPort`,
 *     `instance.ts`), since the app's port is the standalone server's: the
 *     consent screens the browser cannot reach (the simulated IdP's), who
 *     signs in next, a token check
 *     through `MissionService.verifyToken`, `small-mission` (a mission of Ada
 *     with a two-action quota and its token), `developer-mission` (a mission
 *     composed from the GitHub plugin's macro-actions at their trust levels
 *     (`DEVELOPER_TRUST_LEVELS`), for a user of their own, and its token), `bells-scenario` (an account with two users and a mission of the first on it, for the bells spec), `reach-request-scenario` (the same cast, the account sorted into two labels and only the added user rung, and a second account of the first user alone outside the mission, for the reach request spec), `account-request-scenario` (the same cast, a mission on one of the first user's two GitHub accounts, the other with the added user, for the account request spec), `users-scenario` (a user with a
 *     GitHub account, with `supabase` a Supabase one, the people she adds and the operator, for
 *     the users and team specs), `labels-scenario` (the labels spec's user and her GitHub
 *     account), `gmail-account` (a Gmail mailbox of hers, for the correspondent labels), `gmail-mission` (a mission of hers that picks one of them), `github-account` (a GitHub account of Ada's on the mocked repository,
 *     no label yet), `account-labels` (an account's labels and their rights, set below
 *     the screens, for the specs that start from a sorted account), `permission-scenario` (an account of Ada's
 *     and a small mission on it, for the permission-request spec), `upstream` (what the mocked service
 *     received), `seed-day` — a fixture written below the door: a
 *     day of calls recorded through `root.budget` and the audit writer, with
 *     gated and exhausted risks, for the audit pages — and `long-data`, the
 *     layout spec's user and their mission, account and open requests, every
 *     name as long as a real one gets (`LONG_DATA`), seeded once.
 *
 * Run by Playwright's `webServer` (see `playwright.config.ts` next to this
 * file) after `next build`, with `tsx`, from the repository's sources: it
 * needs nothing of `tests/` inside the standalone tree, and the build keeps
 * the test files out of it (`outputFileTracingExcludes`, `next.config.ts`).
 * Never part of the image.
 */
import { base32Decode, totpCode, totpStepOf } from '../../src/server/crypto/totp';
import { cpSync, existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RAILWAY_GRAPHQL_URL } from '@vaubaan/plugin-railway';
import { VERCEL_API_BASE } from '@vaubaan/plugin-vercel';
import { SUPABASE_API_BASE } from '@vaubaan/plugin-supabase';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import type { TrustLevel } from '@vaubaan/policy-engine';
import { ROOT_LEVEL } from '@vaubaan/shared';

import type { MacroActionTrustLevels } from '../../src/lib/missions/macro-actions';
import { catalogOfPlugin } from '../../src/server/accounts/actions-catalog';
import { getRoot, type GatewayRoot } from '../../src/server/compose/root';
import { serializeSecret } from '../../src/server/accounts';
import type { AccountRecord } from '../../src/server/store/types';
import { createGithubAccount } from '../support/accounts/github';
import { seedAccount } from '../support/missions/testing';
import {
  heldBy,
  keepMainApart,
  knownType,
  MAIN_LABEL,
  portedRights,
  rightsAtTemplate,
  rightsAtTrustLevels,
  rightsOfType,
  sortAccount,
  type RightSpec,
} from '../support/store/labels';
import type { UserRecord } from '../../src/server/store/types';
import {
  seedDayOfWork,
  seedLongData,
  sortGithub,
  type AuditRig,
} from '../integration/audit/support';
import { FakeGithub, routeFetch } from '../integration/auth/fake-github';
import { FakeGithubHost } from '../integration/git/fake-github-host';
import { FakeIdp } from '../integration/auth/fake-idp';
import { seedInstance, testRootDeps } from '../integration/missions/support';
import {
  CONTROL_PREFIX,
  controlPort,
  E2E_APPROVER_USER,
  E2E_BELL_ADDED,
  E2E_BELL_CREATOR,
  E2E_AUDIT_USER,
  E2E_GIT,
  E2E_LAYOUT_USER,
  E2E_OPERATOR,
  E2E_REFRESH_USER,
  E2E_LABELS_USER,
  E2E_ACCOUNT_USER,
  E2E_ADDED_USER,
  E2E_LAST_USER,
  GITHUB_SIGN_IN_BASE,
  GITHUB_SIGN_IN_CLIENT,
  IDP_ISSUER,
  instancePort,
  LONG_DATA,
  MOCK_GITHUB,
  MOCK_GITHUB_REFRESH,
  MOCK_VERCEL_PROJECT,
  PUBLIC_URL,
} from './instance';
import { saveTestOidcSignInProvider } from '../support/auth/testing';

const CLIENT = { clientId: 'vaubaan-gateway-e2e', clientSecret: 'e2e-client-secret' };
const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** Where the build writes the app in the standalone tree (the tracing root is the repository). */
const STANDALONE_APP = resolve(APP_DIR, '.next/standalone/apps/gateway');
/** What the image runs: `CMD ["node", "apps/gateway/server.js"]`. */
const STANDALONE_SERVER = resolve(STANDALONE_APP, 'server.js');
/**
 * How long the two listeners keep an idle connection open: longer than a test
 * may last (`playwright.config.ts`, 120 s).
 *
 * The browser's requests are forwarded by Playwright's own HTTP client
 * (`route.fetch`), which keeps its accounts alive and reuses them, and does
 * not retry a reset unless asked to. A Node server closes an idle connection
 * after 5 s by default. A test that leaves the page alone for about that long —
 * a form being filled, a hand changing — can then send its next request on a
 * connection the server is closing at that instant: `route.fetch: socket hang
 * up`, once in a great many runs. With this, the server never closes an
 * account a running test may still reuse.
 */
const IDLE_SOCKET_MS = 180_000;
const LOOPBACK = '127.0.0.1';

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/* ------------------------------------------------------------------------ */
/* The mocked GitHub                                                         */
/* ------------------------------------------------------------------------ */

const GITHUB_API = 'https://api.github.com';

/** The token of a GitHub request, whatever its scheme (`token`, `Bearer`, Basic `x-access-token`). */
function githubTokenOf(authorization: string | null): string | null {
  if (!authorization) return null;
  const [scheme = '', value = ''] = authorization.split(' ');
  if (/^basic$/i.test(scheme)) {
    const decoded = Buffer.from(value, 'base64').toString('utf8');
    return decoded.slice(decoded.indexOf(':') + 1) || null;
  }
  return value || null;
}

/** The one project the mocked Supabase lists. */
const MOCK_SUPABASE_PROJECT = 'abcdefghijklmnopqrst';

/** The one project, and its workspace, the mocked Railway shows a workspace token. */
const MOCK_RAILWAY = {
  workspace: 'vaubaan',
  project: { id: '00000000-0000-4000-8000-00000000e2e1', name: 'gateway' },
  environment: { id: '00000000-0000-4000-8000-00000000e2e2', name: 'production' },
} as const;

/**
 * Railway's GraphQL API as a workspace token sees it, per operation name: no
 * `me` (no user behind the token), the projects of its one workspace.
 */
function railwayAnswerFor(query: string): unknown {
  const operation = /query (\w+)/.exec(query)?.[1];
  const notAuthorized = { data: null, errors: [{ message: 'Not Authorized' }] };
  const { project, environment } = MOCK_RAILWAY;
  switch (operation) {
    case 'vaubaanTokenReach':
      return { data: { projects: { edges: [{ node: { id: project.id, name: project.name } }] } } };
    case 'vaubaanTokenWorkspace':
      return {
        data: { projects: { edges: [{ node: { workspace: { name: MOCK_RAILWAY.workspace } } }] } },
      };
    case 'vaubaanProjects':
      return {
        data: {
          projects: {
            edges: [
              {
                node: {
                  ...project,
                  environments: { edges: [{ node: environment }] },
                  services: { edges: [] },
                },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      };
    default:
      return notAuthorized;
  }
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * GitHub's side of the connect flow and of the calls: the check of a pasted
 * token (`GET /user`), the repository a form names (`GET /repos/{owner}/{repo}`), its
 * branches (discovery and `list_branches`), a file read and the file write. Any other request rejects (`mockFetch`):
 * nothing reaches a network.
 */
function mockedGithub(): MockFetch {
  const api = escapeRegExp(GITHUB_API);
  return mockFetch([
    {
      method: 'GET',
      url: `${GITHUB_API}/user`,
      // A token the mock does not know names nobody: the plugin's check refuses it.
      respond: (call) => {
        const token = githubTokenOf(call.headers.authorization ?? null);
        if (token === MOCK_GITHUB.token) return { login: MOCK_GITHUB.account };
        if (token === MOCK_GITHUB_REFRESH.token) return { login: MOCK_GITHUB_REFRESH.account };
        return { login: null };
      },
    },
    {
      method: 'GET',
      // The one repository a connect form names (one account, one repository).
      url: new RegExp(`^${api}/repos/[^/]+/[^/]+$`),
      respond: (call) => ({
        full_name: new URL(call.url).pathname.split('/').slice(2, 4).join('/'),
        default_branch: 'main',
        private: true,
        archived: false,
      }),
    },
    {
      method: 'GET',
      url: new RegExp(`^${api}/repos/[^/]+/[^/]+/branches(\\?|$)`),
      // The auto-refresh spec's token sees one branch its account does not know yet.
      respond: (call) => {
        const branches =
          githubTokenOf(call.headers.authorization ?? null) === MOCK_GITHUB_REFRESH.token
            ? [MOCK_GITHUB_REFRESH.known, MOCK_GITHUB_REFRESH.appearing].map((name) => ({
                name,
                protected: false,
              }))
            : MOCK_GITHUB.branches;
        // The branches GitHub protects (`?protected=true`, rulesets included), read by discovery.
        return new URL(call.url).searchParams.get('protected') === 'true'
          ? branches.filter((b) => b.protected)
          : branches;
      },
    },
    {
      method: 'GET',
      url: new RegExp(`^${api}/repos/[^/]+/[^/]+/contents/`),
      respond: (call) => {
        const path = new URL(call.url).pathname.split('/contents/')[1] ?? '';
        return {
          type: 'file',
          name: path.split('/').pop(),
          path,
          encoding: 'base64',
          content: Buffer.from('# mocked file\n').toString('base64'),
        };
      },
    },
    // Railway, for the account connected with a pasted workspace token (no
    // Railway app is registered here): the token's check and discovery.
    {
      method: 'POST',
      url: RAILWAY_GRAPHQL_URL,
      respond: (call) => railwayAnswerFor((call.json as { query?: string }).query ?? ''),
    },
    // Vercel, for the account connected with a token scoped to one project:
    // the token's expiry, then the project, read without a team (check and discovery).
    {
      method: 'GET',
      url: `${VERCEL_API_BASE}/v5/user/tokens/current`,
      body: { token: { id: 'tk_e2e', name: 'gateway' } },
    },
    {
      method: 'GET',
      url: `${VERCEL_API_BASE}/v9/projects/${MOCK_VERCEL_PROJECT}`,
      body: { id: MOCK_VERCEL_PROJECT, name: 'site', framework: 'nextjs', accountId: 'team_e2e' },
    },
    // Supabase, for the account connected with a pasted personal access token
    // (no Supabase app is registered here): the token's check and discovery.
    {
      method: 'GET',
      url: `${SUPABASE_API_BASE}/organizations`,
      body: [{ id: 'org-e2e', slug: 'acme', name: 'Acme' }],
    },
    {
      method: 'GET',
      url: `${SUPABASE_API_BASE}/projects`,
      body: [
        {
          id: MOCK_SUPABASE_PROJECT,
          ref: MOCK_SUPABASE_PROJECT,
          name: 'app-staging',
          organization_slug: 'acme',
          region: 'eu-west-1',
          status: 'ACTIVE_HEALTHY',
        },
      ],
    },
    {
      // A file created or updated on a branch (`github__create_or_update_file`).
      method: 'PUT',
      url: new RegExp(`^${api}/repos/[^/]+/[^/]+/contents/`),
      status: 201,
      respond: (call) => ({
        content: {
          path: decodeURIComponent(new URL(call.url).pathname.split('/contents/')[1] ?? ''),
        },
        commit: { sha: 'c0ffee0000000000000000000000000000000000' },
      }),
    },
  ]);
}

/* ------------------------------------------------------------------------ */
/* Fixtures                                                                  */
/* ------------------------------------------------------------------------ */
/** A GitHub account of `userId` on the mocked GitHub's repository, its branches listed. */
async function seedGithub(
  root: GatewayRoot,
  userId: string,
  displayName: string,
): Promise<AccountRecord> {
  return createGithubAccount(root.store, {
    firstUserId: userId,
    displayName,
    token: MOCK_GITHUB.token,
    repository: MOCK_GITHUB.repository,
    branches: MOCK_GITHUB.branches.map((b) => b.name),
    protectedBranches: MOCK_GITHUB.branches.filter((b) => b.protected).map((b) => b.name),
  });
}

/** The risk the executor of "exhaust and claim" spends, and its quota. */
const SMALL_RISK = 'github.read-code';
const SMALL_QUOTA = 2;
/** The label of the small missions: every branch, and the calls naming none. */
const SMALL_LABEL = 'small';
/** The accounts already sorted for small missions: each mission picks the same label. */
const sortedForSmall = new Set<string>();

/**
 * A mission of `creator` on their GitHub account picking the label `small` (two reads a day,
 * ten metadata reads), and its token. The label is written once per account (ADR
 * each-label-carries-its-rights-a-mission-picks-labels); each mission counts on its own.
 */
async function issueSmallMission(
  root: GatewayRoot,
  creator: UserRecord,
  githubAccountId: string,
  name: string,
): Promise<{ mission_id: string; token: string }> {
  if (!sortedForSmall.has(githubAccountId)) {
    const github = root.registry.get('github');
    if (!github) throw new Error('the github plugin is not registered');
    const rights = {
      [SMALL_RISK]: { quota: SMALL_QUOTA },
      'github.read-meta': { quota: 10 },
    };
    // Each label offers its type's actions (risk model §4.7): the code read on the branches'
    // label, the metadata read on root.
    sortAccount(root.store, githubAccountId, {
      labels: {
        [SMALL_LABEL]: { when: ['name *'], rights: rightsOfType(rights, github.plugin, 'branch') },
      },
      account: rightsOfType(rights, github.plugin, ROOT_LEVEL),
    });
    sortedForSmall.add(githubAccountId);
  }
  const issued = await root.missions.service.issue(creator, {
    name,
    accounts: [{ account_id: githubAccountId, labels: [SMALL_LABEL, '*root'] }],
  });
  if (!issued.ok) throw new Error(`mission "${name}" was not issued`);
  return { mission_id: issued.mission.id, token: issued.token.secret };
}

/** The body of `/account-labels`: each label's rules and macro-action levels. */
interface AccountLabelsBody {
  readonly account_id: string;
  readonly labels?: Readonly<
    Record<string, { readonly when: readonly string[]; readonly levels: MacroActionTrustLevels }>
  >;
  /** The resource type the labels hold, on an account whose seeded items name none. */
  readonly level?: string;
  readonly account?: MacroActionTrustLevels;
  /** A quota set by hand on a right, on every label of the call and on "account". */
  readonly quotas?: Readonly<Record<string, number>>;
}

/**
 * What a developer mission ticks on GitHub's branches: Read and Propose at Trusting
 * (reads, pushes and pull requests run freely, a force-push or a branch delete
 * asks first, limits ×3), Administer the branch at Careful (a workflow file write asks
 * first, at its base budget of 50).
 */
const DEVELOPER_TRUST_LEVELS = {
  'github.read-code': 'trusting',
  'github.branch-write': 'trusting',
  'github.git-push': 'trusting',
  'github.bulk-file-write': 'trusting',
  'github.create-pr': 'trusting',
  'github.branch-delete': 'trusting',
  'github.force-push': 'trusting',
  'github.branch-protection-write': 'careful',
  'github.workflow-write-via-file': 'careful',
} as const;

/**
 * The same on the whole repository, root (github 7.0.0): Read the repository (the branch
 * list, a clone) and Discuss (a pull request's own part) at Trusting, Administer the
 * repository at Careful.
 */
const DEVELOPER_ROOT_TRUST_LEVELS = {
  'github.read-meta': 'trusting',
  'github.read-repository': 'trusting',
  'github.pr-write': 'trusting',
  'github.comment-write': 'trusting',
  'github.label-write': 'trusting',
  'github.issue-write': 'trusting',
  'github.secret-write': 'careful',
  'github.secret-delete': 'careful',
  'github.variable-write': 'careful',
  'github.variable-delete': 'careful',
} as const;

/**
 * Sorts a GitHub account into the label `develop`, every branch but main now and later (main
 * in its own label, `keepMainApart`), with the
 * rights the plugin's branch actions give at `DEVELOPER_TRUST_LEVELS`, and root with
 * those its root actions give at `DEVELOPER_ROOT_TRUST_LEVELS` (each label decides its
 * level); returns the draft account picking both.
 */
function developerLabels(
  root: GatewayRoot,
  accountId: string,
): { account_id: string; labels: string[] } {
  const github = root.registry.get('github');
  if (!github) throw new Error('the github plugin is not registered');
  const catalog = catalogOfPlugin(github.plugin);
  // SDK 6 keeps main apart by its label: no protected write on main (no 5.x merge-protected).
  const branches = rightsAtTrustLevels(catalog, DEVELOPER_TRUST_LEVELS);
  const write = branches['github.branch-write'];
  // Each label offers its type's actions (risk model §4.7): the branches' rights on the branch
  // labels, the repository's on root.
  sortAccount(root.store, accountId, {
    labels: Object.fromEntries(
      Object.entries(keepMainApart(branches, 'develop')).map(([name, label]) => [
        name,
        { ...label, rights: rightsOfType(label.rights ?? {}, github.plugin, 'branch') },
      ]),
    ),
    // Creating a branch is root's (github.branch-create), granted as writing one.
    account: {
      ...rightsOfType(
        rightsAtTrustLevels(catalog, DEVELOPER_ROOT_TRUST_LEVELS),
        github.plugin,
        'root',
      ),
      ...(write !== undefined ? { 'github.branch-create': write } : {}),
    },
  });
  return { account_id: accountId, labels: [MAIN_LABEL, 'develop', '*root'] };
}

/**
 * A mission of the approver on a GitHub account of their own, composed from
 * the plugin's macro-actions as shipped at `DEVELOPER_TRUST_LEVELS`: its gated entries
 * are what the "approve an action" scenario is about. The account holds a token of the
 * mocked GitHub, so an approved call goes all the way to the service.
 */
async function issueDeveloperMission(
  root: GatewayRoot,
  name: string,
): Promise<{ mission_id: string; token: string }> {
  const user = await root.store.users.upsertFromIdp({
    issuer: IDP_ISSUER,
    subject: E2E_APPROVER_USER.sub,
    email: E2E_APPROVER_USER.email,
    displayName: E2E_APPROVER_USER.name,
  });
  const account = await seedGithub(root, user.id, 'hedy-org');
  const issued = await root.missions.service.issue(user, {
    name,
    accounts: [developerLabels(root, account.id)],
  });
  if (!issued.ok)
    throw new Error(`mission "${name}" was not issued from the developer trust levels`);
  return { mission_id: issued.mission.id, token: issued.token.secret };
}

/**
 * A mission of the approver at `DEVELOPER_TRUST_LEVELS`, on a token whose repository
 * is real git (`E2E_GIT`), and its token.
 */
async function issueGitMission(
  root: GatewayRoot,
  name: string,
): Promise<{ mission_id: string; token: string }> {
  const user = await root.store.users.upsertFromIdp({
    issuer: IDP_ISSUER,
    subject: E2E_APPROVER_USER.sub,
    email: E2E_APPROVER_USER.email,
    displayName: E2E_APPROVER_USER.name,
  });
  const account = await createGithubAccount(root.store, {
    firstUserId: user.id,
    displayName: 'acme-git',
    token: E2E_GIT.token,
    repository: E2E_GIT.repository,
  });
  // Every branch, now and later (the label's rule): the spec pushes a branch discovery has
  // not listed.
  const issued = await root.missions.service.issue(user, {
    name,
    accounts: [developerLabels(root, account.id)],
  });
  if (!issued.ok) throw new Error(`mission "${name}" was not issued`);
  return { mission_id: issued.mission.id, token: issued.token.secret };
}

async function main(): Promise<void> {
  if (!existsSync(STANDALONE_SERVER)) {
    throw new Error(
      `${STANDALONE_SERVER} is missing — run "npm run build" first (npm run test:e2e does)`,
    );
  }
  const port = instancePort();
  const idp = new FakeIdp({ issuer: IDP_ISSUER, ...CLIENT });
  // GitHub as a sign-in provider: added by the sign-in spec through Settings, removed after.
  const githubSignIn = new FakeGithub(
    GITHUB_SIGN_IN_CLIENT.clientId,
    GITHUB_SIGN_IN_CLIENT.clientSecret,
    GITHUB_SIGN_IN_BASE,
  );
  // No default user: the IdP has no claims to hand out until a spec says who
  // signs in (`idp/next-user`), so a spec that forgets to fails at its sign-in.
  const mocked = mockedGithub();
  // The git remote spec's repository: real git behind a GitHub stand-in, reached
  // with its own token; every other service request goes to the mock.
  const gitHost = await FakeGithubHost.start();
  await gitHost.createRepository(E2E_GIT.repository);
  gitHost.acceptToken(E2E_GIT.token, { contents: 'write', workflows: 'write', metadata: 'read' });
  const gitOwner = `/${E2E_GIT.repository.split('/')[0]}/`;
  const github: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const toGitHost =
      url.pathname.startsWith(gitOwner) || url.pathname.startsWith(`/repos${gitOwner}`);
    return toGitHost ? gitHost.fetch(input, init) : mocked(input, init);
  };

  // Build the root where production code looks for it (`globalThis`), before
  // Next boots: the app's own `getRoot()` then finds it already there.
  const root = await getRoot(
    testRootDeps({
      publicUrl: PUBLIC_URL,
      // The admin rule names the operator of the users spec. No spec reaches the
      // published versions feed: the check is off (Administration › Plugins says so).
      // The hourly refresh waits half a day: no tick refreshes the seeded accounts
      // (their credentials are not the mocked services'); a page still refreshes a
      // stale account on open (auto-refresh.spec.ts).
      env: {
        VAUBAAN_ADMIN_EMAILS: E2E_OPERATOR.email,
        VAUBAAN_UPDATES_CHECK: 'false',
        VAUBAAN_ACCOUNTS_REFRESH_INTERVAL: '24h',
      },
      deps: {
        oidc: {
          fetch: routeFetch({
            [idp.issuer.origin]: idp.fetch,
            [githubSignIn.base.origin]: githubSignIn.fetch,
          }),
        },
        serviceFetch: github,
        // Messaging addresses (the notifications spec): a stand-in for the services'
        // incoming webhooks, which answers the status a path ends with (`…/status-404`), 200
        // otherwise; nothing leaves the machine and no name is resolved.
        notificationFetch: async (input) => {
          const url = new URL(input instanceof Request ? input.url : String(input));
          const status = /\/status-(\d{3})$/.exec(url.pathname)?.[1];
          return new Response(null, { status: status ? Number(status) : 200 });
        },
        notificationResolve: async () => [{ address: '93.184.215.14', family: 4 }],
        // Mail is a channel of notifications here, while the sign-in accounts keep handing
        // their links to the administrator (no `mail.*` configured): a notice goes nowhere.
        notificationMailer: {
          sendLink: async () => {
            throw new Error('the e2e instance mails no link');
          },
          sendNotice: async () => undefined,
        },
      },
    }),
  );
  await saveTestOidcSignInProvider(root.store.config, {
    issuer: idp.issuer.href,
    clientId: CLIENT.clientId,
    clientSecret: CLIENT.clientSecret,
    claims: { sub: 'sub', email: 'email', groups: 'groups' },
    allowedEmailDomains: [],
  });
  // The company directory of the specs enforces its own second factor: its people sign
  // in without the gateway's code — its administrators never (ADR
  // administrators-live-in-the-instance §7), and the specs answer it for them.
  await root.auth.signInProviders.setWaiver('idp', 'always');
  // Seeded under the issuer their ID tokens will carry: the same people sign in below.
  const seeded = await seedInstance(root, idp.iss, {
    github: {
      repository: MOCK_GITHUB.repository,
      branches: MOCK_GITHUB.branches.map((b) => b.name),
      protectedBranches: MOCK_GITHUB.branches.filter((b) => b.protected).map((b) => b.name),
    },
  });
  // Ada's GitHub account holds a token of the mocked GitHub, so her
  // missions' calls go all the way through the door to the mocked service.
  await root.store.accounts.reconnect(
    seeded.github.account.id,
    serializeSecret({
      kind: 'api-key',
      fields: { token: MOCK_GITHUB.token, repository: MOCK_GITHUB.repository },
      metadata: {},
    }),
  );

  // The control endpoints: the launcher's own listener, beside the app's port.
  /** What `long-data` seeded, handed back to every later call. */
  let longData: Record<string, string> | null = null;
  const control = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', `http://${LOOPBACK}:${controlPort()}`);
      if (url.pathname === `${CONTROL_PREFIX}/idp/authorize`) {
        // The consent step of the simulated IdP: answer with the callback URL
        // the IdP would redirect the browser to.
        const authorization = new URL('/authorize', idp.issuer);
        authorization.search = url.search;
        sendJson(res, 200, { callback: idp.authorize(authorization).href });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/idp/next-user` && req.method === 'POST') {
        // Who the simulated IdP signs in at the next consent.
        const user = JSON.parse(await readBody(req)) as {
          sub: string;
          email: string;
          name: string;
        };
        idp.nextClaims = { ...user, groups: [] };
        sendJson(res, 200, { ok: true });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/github/authorize`) {
        // The consent step of the simulated GitHub sign-in.
        const authorization = new URL('/login/oauth/authorize', githubSignIn.base);
        authorization.search = url.search;
        sendJson(res, 200, { callback: githubSignIn.authorize(authorization).href });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/github/next-user` && req.method === 'POST') {
        const user = JSON.parse(await readBody(req)) as {
          id: number;
          login: string;
          email: string;
        };
        githubSignIn.nextUser = {
          id: user.id,
          login: user.login,
          name: null,
          emails: [{ email: user.email, primary: true, verified: true }],
        };
        sendJson(res, 200, { ok: true });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/local/setup` && req.method === 'POST') {
        // The sign-in-accounts spec's second scenario starts with the service in place.
        if (!(await root.auth.signInProviders.view('local'))) {
          await root.auth.signInProviders.save(
            {
              id: 'local',
              kind: 'local',
              name: '',
              issuer: '',
              clientId: '',
              clientSecret: null,
              allowedEmailDomains: [],
              invitationOnly: true,
            },
            'create',
          );
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/master-key` && req.method === 'GET') {
        // The key file an administrator was handed: what the recovery spec uploads.
        sendJson(res, 200, {
          file: `${Buffer.from(root.config.encryption.masterKey).toString('base64')}\n`,
        });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/recovery/cleanup` && req.method === 'POST') {
        await root.store.config.delete('recovery.last');
        // Who the recovery spec named stops administering: the other specs know Ada as a user.
        for (const d of await root.store.administrators.list()) {
          if (d.origin === 'recovered') await root.store.administrators.remove(d.id);
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/factor/code` && req.method === 'POST') {
        // The code the person's authenticator app shows now. A code is never accepted
        // twice in one time step; the specs sign one person in more often than that,
        // so the last accepted step is forgotten first.
        const { email } = JSON.parse(await readBody(req)) as { email: string };
        for (const user of await root.store.users.findByEmail(email.toLowerCase())) {
          const secret = await root.store.secondFactors.readSecret(user.id, 'totp');
          const bytes = secret ? base32Decode(secret) : null;
          if (!bytes) continue;
          root.store.db
            .prepare('UPDATE user_second_factors SET last_step = NULL WHERE user_id = ?')
            .run(user.id);
          sendJson(res, 200, { code: totpCode(bytes, totpStepOf(Date.now())) });
          return;
        }
        sendJson(res, 404, { error: 'no second factor for this address' });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/local/cleanup` && req.method === 'POST') {
        // What the sign-in-accounts spec leaves behind: the service, its accounts and
        // their people (keyed by the service's urn issuer), the invitations.
        for (const account of await root.store.signInAccounts.list('local')) {
          await root.store.signInAccounts.remove(account.id);
        }
        root.store.db.prepare("DELETE FROM users WHERE issuer = 'urn:vaubaan:local:local'").run();
        if (await root.auth.signInProviders.view('local'))
          await root.auth.signInProviders.remove('local');
        for (const invitation of await root.store.invitations.list()) {
          await root.store.invitations.remove(invitation.email);
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/github/cleanup` && req.method === 'POST') {
        // What the sign-in spec leaves behind when it fails half-way.
        if (await root.auth.signInProviders.view('github'))
          await root.auth.signInProviders.remove('github');
        for (const invitation of await root.store.invitations.list()) {
          await root.store.invitations.remove(invitation.email);
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/service-pages`) {
        // The service pages a browser is sent to during a connect flow: none
        // today, every shipped service of these specs connects with a pasted token.
        sendJson(res, 200, { pages: [] });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/service-page`) {
        sendJson(res, 404, { error: 'not a page of a mocked service' });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/upstream`) {
        // What the mocked service received, and whether each request carried
        // the token of Ada's account. The token itself is handed over so a
        // spec can check it never reached the executor.
        sendJson(res, 200, {
          account_token: MOCK_GITHUB.token,
          calls: mocked.calls.map((call) => ({
            method: call.method,
            url: call.url,
            with_account_token:
              githubTokenOf(call.headers.authorization ?? null) === MOCK_GITHUB.token,
          })),
        });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/github-account` && req.method === 'POST') {
        // A GitHub account of Ada's own on the mocked repository (its three branches), for a
        // spec that sorts it into labels of its own without touching the shared acme-org.
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        const account = await seedGithub(root, seeded.ada.id, name);
        sendJson(res, 200, { account_id: account.id });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/account-labels` && req.method === 'POST') {
        // What a user sets on an account's labels until the account screen edits rights and
        // offers presets (Lot 6): its labels, their rules, and the rights the plugin's
        // macro-actions give at these levels; `account`: the built-in label's.
        const body = JSON.parse(await readBody(req)) as AccountLabelsBody;
        const account = await root.store.accounts.getById(body.account_id);
        if (!account) throw new Error(`no account ${body.account_id}`);
        const plugin = root.registry.get(account.service);
        if (!plugin) throw new Error(`the ${account.service} plugin is not registered`);
        const rightsAt = (levels: MacroActionTrustLevels, root: boolean) => {
          // One level on every action of the label's side (each named): that template over the
          // plugin's actions, as the rights editor shows it; otherwise each named action's right
          // at its level (`catalogOfPlugin`). An action left out grants nothing.
          const one = [...new Set(Object.values(levels))];
          const groups = (catalogOfPlugin(plugin.plugin).macro_actions ?? [])
            .filter((macro) => (macro.level === ROOT_LEVEL) === root)
            .map((macro) => macro.id);
          const everyGroup = groups.every((id) => id in levels);
          const { actions } = plugin.plugin;
          const rights =
            actions !== undefined && one.length === 1 && everyGroup
              ? rightsAtTemplate(actions, one[0] as TrustLevel)
              : rightsAtTrustLevels(catalogOfPlugin(plugin.plugin), levels);
          for (const [risk, quota] of Object.entries(body.quotas ?? {})) {
            const right = rights[risk];
            if (right === undefined) continue;
            rights[risk] = typeof right === 'string' ? { gate: right, quota } : { ...right, quota };
          }
          return rights;
        };
        // Each label offers its type's actions (risk model §4.7) and is given its type: the
        // body's `level` (what a caller says, the main way); a body without one, the one type
        // other than root its rights name (a fixture whose rights name two refuses, naming the
        // label), else the one the account's items name. Root gets its own actions.
        const rootType = plugin.plugin.resourceTypes?.find((t) => t.parent === undefined)?.id;
        const typeOfAction = new Map((plugin.plugin.actions ?? []).map((a) => [a.id, a.type]));
        const labelType = (name: string, rights: Readonly<Record<string, RightSpec>>): string => {
          if (body.level !== undefined) return body.level;
          const types = [
            ...new Set(
              Object.keys(portedRights(rights))
                .map((id) => typeOfAction.get(id))
                .filter((t): t is string => t !== undefined && t !== rootType),
            ),
          ];
          if (types.length > 1) {
            throw new Error(
              `account-labels: the rights of label "${name}" name several types (${types.join(', ')}): say its \`level\``,
            );
          }
          return types[0] ?? knownType(root.store, account.id);
        };
        sortAccount(root.store, account.id, {
          ...(body.level !== undefined ? { level: body.level } : {}),
          labels: Object.fromEntries(
            Object.entries(body.labels ?? {}).map(([name, label]) => {
              const rights = rightsAt(label.levels, false);
              const level = labelType(name, rights);
              return [
                name,
                { level, when: label.when, rights: rightsOfType(rights, plugin.plugin, level) },
              ];
            }),
          ),
          ...(body.account
            ? { account: rightsOfType(rightsAt(body.account, true), plugin.plugin, ROOT_LEVEL) }
            : {}),
        });
        sendJson(res, 200, { ok: true });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/small-mission` && req.method === 'POST') {
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        sendJson(
          res,
          200,
          await issueSmallMission(root, seeded.ada, seeded.github.account.id, name),
        );
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/git-mission` && req.method === 'POST') {
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        sendJson(res, 200, await issueGitMission(root, name));
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/git-refs`) {
        // The refs of the repository behind the stand-in, as GitHub would hold them.
        sendJson(res, 200, await gitHost.refs(E2E_GIT.repository));
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/developer-mission` && req.method === 'POST') {
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        sendJson(res, 200, await issueDeveloperMission(root, name));
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/bells-scenario` && req.method === 'POST') {
        // The bells spec: Emmy's GitHub account, Rosalind added as a user, and a mission of
        // Emmy's at the developer trust levels on it. Both are its users: both answer, both bells lit.
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        const [creator, added] = await Promise.all(
          [E2E_BELL_CREATOR, E2E_BELL_ADDED].map((user) =>
            root.store.users.upsertFromIdp({
              issuer: IDP_ISSUER,
              subject: user.sub,
              email: user.email,
              displayName: user.name,
            }),
          ),
        );
        if (!creator || !added) throw new Error('the bells cast was not created');
        const account = await seedGithub(root, creator.id, `${name} account`);
        await root.accounts.service.addUser({ user: creator }, account.id, added.email);
        const issued = await root.missions.service.issue(creator, {
          name,
          accounts: [developerLabels(root, account.id)],
        });
        if (!issued.ok) throw new Error(`mission "${name}" was not issued`);
        sendJson(res, 200, {
          mission_id: issued.mission.id,
          token: issued.token.secret,
          account_id: account.id,
        });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/reach-request-scenario` && req.method === 'POST') {
        // The reach request spec: Emmy's GitHub account, Rosalind added as a user, sorted into
        // `feature` (feature/billing) and `release` (release-1, release-2), each accepting reads, main in
        // Unsorted; only Rosalind's bell is on. Emmy's mission picks `feature`. Emmy's second
        // account, hers alone and not in the mission, lists `far` in `far-label`.
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        const [creator, added] = await Promise.all(
          [E2E_BELL_CREATOR, E2E_BELL_ADDED].map((user) =>
            root.store.users.upsertFromIdp({
              issuer: IDP_ISSUER,
              subject: user.sub,
              email: user.email,
              displayName: user.name,
            }),
          ),
        );
        if (!creator || !added) throw new Error('the reach request cast was not created');
        const account = await createGithubAccount(root.store, {
          firstUserId: creator.id,
          displayName: `${name} account`,
          token: MOCK_GITHUB.token,
          repository: MOCK_GITHUB.repository,
          branches: [...MOCK_GITHUB.branches.map((b) => b.name), 'release-2'],
          protectedBranches: MOCK_GITHUB.branches.filter((b) => b.protected).map((b) => b.name),
        });
        await root.accounts.service.addUser({ user: creator }, account.id, added.email);
        const github = root.registry.get('github');
        if (!github) throw new Error('the github plugin is not registered');
        // Each label offers its type's actions (risk model §4.7).
        const read = rightsAtTrustLevels(catalogOfPlugin(github.plugin), {
          'github.read-code': 'autonomous',
        });
        const reads = rightsOfType(read, github.plugin, 'branch');
        sortAccount(root.store, account.id, {
          labels: {
            feature: { when: ['name feature/billing'], rights: reads },
            release: { when: ['name release-*'], rights: reads },
          },
          account: rightsOfType(read, github.plugin, ROOT_LEVEL),
        });
        // Only the added user is rung: the creator lights their bell, then turns off their own.
        const lit = await root.authority.bells.setBell(creator, account, added.id, true);
        const quiet = await root.authority.bells.setBell(creator, account, creator.id, false);
        if (!lit.ok || !quiet.ok) throw new Error('the bells were not switched');
        const far = await createGithubAccount(root.store, {
          firstUserId: creator.id,
          displayName: `${name} far`,
          token: MOCK_GITHUB.token,
          repository: MOCK_GITHUB.repository,
          branches: ['far'],
        });
        sortAccount(root.store, far.id, {
          labels: { 'far-label': { when: ['name far'], rights: reads } },
        });
        const issued = await root.missions.service.issue(creator, {
          name,
          accounts: [{ account_id: account.id, labels: ['feature', '*root'] }],
        });
        if (!issued.ok) throw new Error(`mission "${name}" was not issued`);
        sendJson(res, 200, {
          mission_id: issued.mission.id,
          token: issued.token.secret,
          account_id: account.id,
        });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/account-request-scenario` && req.method === 'POST') {
        // The account request spec: Emmy's mission holds her first GitHub account; her second
        // one, Rosalind added as a user and sorted into `release`, is not in it. Rosalind is the
        // only user of a third, Emmy cannot use it.
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        const [creator, added] = await Promise.all(
          [E2E_BELL_CREATOR, E2E_BELL_ADDED].map((user) =>
            root.store.users.upsertFromIdp({
              issuer: IDP_ISSUER,
              subject: user.sub,
              email: user.email,
              displayName: user.name,
            }),
          ),
        );
        if (!creator || !added) throw new Error('the account request cast was not created');
        const github = root.registry.get('github');
        if (!github) throw new Error('the github plugin is not registered');
        // A branch label offers the branches' actions (risk model §4.7).
        const reads = rightsOfType(
          rightsAtTrustLevels(catalogOfPlugin(github.plugin), { 'github.read-code': 'autonomous' }),
          github.plugin,
          'branch',
        );
        const first = await seedGithub(root, creator.id, `${name} main`);
        sortAccount(root.store, first.id, {
          labels: { feature: { when: ['name feature/billing'], rights: reads } },
        });
        const second = await seedGithub(root, creator.id, `${name} second`);
        sortAccount(root.store, second.id, {
          labels: { release: { when: ['name release-1'], rights: reads } },
        });
        await root.accounts.service.addUser({ user: creator }, second.id, added.email);
        await seedGithub(root, added.id, `${name} Rosalind's own`);
        const issued = await root.missions.service.issue(creator, {
          name,
          accounts: [{ account_id: first.id, labels: ['feature'] }],
        });
        if (!issued.ok) throw new Error(`mission "${name}" was not issued`);
        sendJson(res, 200, {
          mission_id: issued.mission.id,
          token: issued.token.secret,
          account_id: second.id,
        });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/users-scenario` && req.method === 'POST') {
        // The cast of the users spec, known to the instance as after a first sign-in,
        // and a GitHub account Ines is the only user of; with `supabase`, a Supabase one too.
        const { name, supabase } = JSON.parse(await readBody(req)) as {
          name: string;
          supabase?: boolean;
        };
        const [ines] = await Promise.all(
          [E2E_ACCOUNT_USER, E2E_ADDED_USER, E2E_LAST_USER, E2E_OPERATOR].map((user) =>
            root.store.users.upsertFromIdp({
              issuer: IDP_ISSUER,
              subject: user.sub,
              email: user.email,
              displayName: user.name,
            }),
          ),
        );
        if (!ines) throw new Error('the first user of the users spec was not created');
        const account = await seedGithub(root, ines.id, name);
        const second = supabase
          ? await seedAccount(root.store, {
              service: 'supabase',
              firstUserId: ines.id,
              displayName: `${name} Supabase`,
              resources: [{ ref: MOCK_SUPABASE_PROJECT, displayName: 'app', env: null }],
            })
          : null;
        sendJson(res, 200, {
          account_id: account.id,
          supabase_account_id: second?.account.id ?? null,
        });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/permission-scenario` && req.method === 'POST') {
        // The permission spec's own GitHub account of Ada's (the mocked GitHub's token), and a
        // small mission on it: what the spec's user then sets on its labels touches no
        // account another spec reads.
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        const account = await seedGithub(root, seeded.ada.id, name);
        const mission = await issueSmallMission(root, seeded.ada, account.id, name);
        sendJson(res, 200, { account_id: account.id, ...mission });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/labels-scenario` && req.method === 'POST') {
        // The labels spec's user, known as after a first sign-in, with a GitHub account of
        // her own on the mocked GitHub's repositories.
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        const user = await root.store.users.upsertFromIdp({
          issuer: IDP_ISSUER,
          subject: E2E_LABELS_USER.sub,
          email: E2E_LABELS_USER.email,
          displayName: E2E_LABELS_USER.name,
        });
        const account = await seedGithub(root, user.id, name);
        sendJson(res, 200, { account_id: account.id });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/gmail-account` && req.method === 'POST') {
        // A Gmail mailbox of the labels spec's user: its correspondents qualify permissions,
        // labelled in the account page's Correspondents section (`correspondents-section.tsx`).
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        const user = await root.store.users.upsertFromIdp({
          issuer: IDP_ISSUER,
          subject: E2E_LABELS_USER.sub,
          email: E2E_LABELS_USER.email,
          displayName: E2E_LABELS_USER.name,
        });
        const account = await seedAccount(root.store, {
          service: 'gmail',
          firstUserId: user.id,
          displayName: name,
          resources: [],
        });
        sendJson(res, 200, { account_id: account.account.id });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/gmail-mission` && req.method === 'POST') {
        // A mission of the labels spec's user on her mailbox that picks a correspondent label
        // by its name (Gmail is SDK 6: the label is one of the account's sorting).
        const body = JSON.parse(await readBody(req)) as {
          account_id: string;
          label: string;
          name: string;
        };
        const user = await root.store.users.upsertFromIdp({
          issuer: IDP_ISSUER,
          subject: E2E_LABELS_USER.sub,
          email: E2E_LABELS_USER.email,
          displayName: E2E_LABELS_USER.name,
        });
        const issued = await root.missions.service.issue(user, {
          name: body.name,
          accounts: [{ account_id: body.account_id, labels: [body.label] }],
        });
        if (!issued.ok) {
          sendJson(res, 400, { error: JSON.stringify(issued) });
          return;
        }
        sendJson(res, 200, { mission_id: issued.mission.id });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/partial-loss-scenario` && req.method === 'POST') {
        // Ines, of the users spec, uses a GitHub account (the mocked GitHub's token) and a
        // Supabase one, and has a mission on both: disconnecting the first must leave
        // the mission running on the second.
        const { name } = JSON.parse(await readBody(req)) as { name: string };
        const user = await root.store.users.upsertFromIdp({
          issuer: IDP_ISSUER,
          subject: E2E_ACCOUNT_USER.sub,
          email: E2E_ACCOUNT_USER.email,
          displayName: E2E_ACCOUNT_USER.name,
        });
        const github = await seedGithub(root, user.id, name);
        const { account: supabase } = await seedAccount(root.store, {
          service: 'supabase',
          firstUserId: user.id,
          displayName: `${name} Supabase`,
          resources: [{ ref: MOCK_SUPABASE_PROJECT, displayName: 'app', env: null }],
        });
        const githubPlugin = root.registry.get('github');
        if (!githubPlugin) throw new Error('the github plugin is not registered');
        const issued = await root.missions.service.issue(user, {
          name: `Both accounts of ${name}`,
          accounts: [
            heldBy(
              root.store,
              github.id,
              'all',
              rightsAtTrustLevels(catalogOfPlugin(githubPlugin.plugin), {
                'github.read-code': 'careful',
              }),
            ),
            heldBy(root.store, supabase.id, 'all', {
              'supabase.read-data': { quota: 10 },
            }),
          ],
        });
        if (!issued.ok) throw new Error(`partial-loss mission refused: ${JSON.stringify(issued)}`);
        sendJson(res, 200, {
          account_id: github.id,
          mission_id: issued.mission.id,
          mission_name: issued.mission.name,
          token: issued.token.secret,
        });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/stale-account` && req.method === 'POST') {
        // The auto-refresh spec: Katherine's GitHub account, last refreshed two hours
        // ago, knowing one branch of the two its repository now has.
        const user = await root.store.users.upsertFromIdp({
          issuer: IDP_ISSUER,
          subject: E2E_REFRESH_USER.sub,
          email: E2E_REFRESH_USER.email,
          displayName: E2E_REFRESH_USER.name,
        });
        const account = await createGithubAccount(root.store, {
          firstUserId: user.id,
          displayName: MOCK_GITHUB_REFRESH.account,
          token: MOCK_GITHUB_REFRESH.token,
          repository: MOCK_GITHUB_REFRESH.repository,
          branches: [MOCK_GITHUB_REFRESH.known],
        });
        await root.store.accounts.setMetadata(account.id, {
          fields: { repository: MOCK_GITHUB_REFRESH.repository },
          credential_kind: 'api-key',
          discovery: {
            at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
            ok: true,
            count: 1,
            error: null,
            afterCall: null,
          },
        });
        sendJson(res, 200, { account_id: account.id });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/verify-token` && req.method === 'POST') {
        const { token } = JSON.parse(await readBody(req)) as { token: string };
        const verification = await root.missions.service.verifyToken(token);
        sendJson(res, 200, {
          outcome: verification.outcome,
          reason: verification.outcome === 'retired' ? verification.reason : null,
          mission_status: verification.outcome === 'unknown' ? null : verification.mission.status,
        });
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/seed-day` && req.method === 'POST') {
        // A user of their own, with their own GitHub account: the open
        // requests this leaves behind are in nobody else's inbox.
        const user = await root.store.users.upsertFromIdp({
          issuer: IDP_ISSUER,
          subject: E2E_AUDIT_USER.sub,
          email: E2E_AUDIT_USER.email,
          displayName: E2E_AUDIT_USER.name,
        });
        const account = await seedAccount(root.store, {
          service: 'github',
          firstUserId: user.id,
          displayName: 'grace-org',
          resources: [{ ref: 'grace/app' }],
        });
        // Recorded below the door, through the root's own budget: the day
        // holds gated and refused calls no mocked service could answer.
        const rig: AuditRig = {
          root,
          seeded: { ...seeded, ada: user, github: account },
          budget: root.budget,
        };
        // The account sorted as the audit suites sort theirs: the label the day's mission picks.
        sortGithub(root, rig.seeded);
        sendJson(res, 200, await seedDayOfWork(rig));
        return;
      }
      if (url.pathname === `${CONTROL_PREFIX}/long-data` && req.method === 'POST') {
        // The layout spec's user, alone in their inbox, with a GitHub account of their own
        // whose names and resource are as long as real ones get. Seeded once: a spec that
        // asks again (a new worker after a failed test) gets the same data.
        if (longData) {
          sendJson(res, 200, longData);
          return;
        }
        const user = await root.store.users.upsertFromIdp({
          issuer: IDP_ISSUER,
          subject: E2E_LAYOUT_USER.sub,
          email: E2E_LAYOUT_USER.email,
          displayName: E2E_LAYOUT_USER.name,
        });
        const account = await seedAccount(root.store, {
          service: 'github',
          firstUserId: user.id,
          displayName: LONG_DATA.account,
          // As GitHub 6.0.0's discovery lists them: the repository (the root type, in the root
          // label), then its branches. `work` takes the release branches only: the other one is in
          // Unsorted, by the rules, with its long name.
          resources: [
            { ref: LONG_DATA.repository, level: 'repository' },
            ...[LONG_DATA.branch, LONG_DATA.unsortedBranch].map((branch) => ({
              ref: `${LONG_DATA.repository}:${branch}`,
              displayName: branch,
              level: 'branch',
            })),
          ],
        });
        const rig: AuditRig = {
          root,
          seeded: { ...seeded, ada: user, github: account },
          budget: root.budget,
        };
        sortGithub(root, rig.seeded, {}, account.account.id, ['name release*']);
        longData = { ...(await seedLongData(rig, LONG_DATA)), account_id: account.account.id };
        sendJson(res, 200, longData);
        return;
      }
      sendJson(res, 404, { error: 'not a control endpoint' });
    })().catch((err: unknown) => {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    });
  });
  // Up before the app: Playwright waits for the app's `/healthz`, so a spec never
  // reaches a control endpoint that is not listening yet.
  control.keepAliveTimeout = IDLE_SOCKET_MS;
  await new Promise<void>((ready, failed) => {
    control.once('error', failed);
    control.listen(controlPort(), LOOPBACK, ready);
  });

  // What deploy/docker/Dockerfile copies beside server.js: Next leaves the static
  // assets and `public/` out of the standalone tree.
  cpSync(resolve(APP_DIR, '.next/static'), resolve(STANDALONE_APP, '.next/static'), {
    recursive: true,
  });
  cpSync(resolve(APP_DIR, 'public'), resolve(STANDALONE_APP, 'public'), { recursive: true });
  // The two variables server.js reads, as the image sets them (`ENV PORT`, `ENV
  // HOSTNAME`). A shell usually exports HOSTNAME as the machine's name: without the
  // second line the server would listen on that address.
  process.env.PORT = String(port);
  process.env.HOSTNAME = LOOPBACK;
  // The third variable server.js reads: how long it keeps an idle connection open.
  process.env.KEEP_ALIVE_TIMEOUT = String(IDLE_SOCKET_MS);
  // The image's own entry point, unmodified. It changes the working directory to its
  // own; every path of this file is absolute. The root is already where its
  // `getRoot()` looks.
  createRequire(import.meta.url)(STANDALONE_SERVER);
  process.stdout.write(
    `ephemeral instance: ${STANDALONE_SERVER} on http://${LOOPBACK}:${port} as ${PUBLIC_URL}, ` +
      `control endpoints on port ${controlPort()}\n`,
  );
  const stop = (): void => {
    control.close();
    void root.close().finally(() => process.exit(0));
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
