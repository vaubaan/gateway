/**
 * Coordinates of the ephemeral instance, shared by its launcher, the
 * Playwright configuration and the specs. Fake hosts under the reserved
 * `.test` TLD: nothing here resolves on a network.
 */

/** The instance's `public_url`: what the browser believes it is talking to. */
export const PUBLIC_URL = 'https://gateway.e2e.test';
/** The simulated identity provider (the in-process `FakeIdp`). */
export const IDP_ISSUER = 'https://idp.e2e.test';
/**
 * The simulated GitHub of the sign-in spec (the in-process `FakeGithub`, laid out
 * as a GitHub Enterprise Server). It is a sign-in provider only while that spec
 * adds it.
 */
export const GITHUB_SIGN_IN_BASE = 'https://github.e2e.test';
export const GITHUB_SIGN_IN_CLIENT = {
  clientId: 'Ov23liE2eSignIn',
  clientSecret: 'e2e-github-sign-in-secret',
} as const;
/**
 * Test-only control endpoints of the launcher. They are served by the launcher's
 * own listener, on the port after the app's (`controlUrl`): the app's port
 * belongs to the standalone server the image ships, which the launcher starts
 * unmodified.
 */
export const CONTROL_PREFIX = '/__e2e';

const DEFAULT_PORT = 3105;

/** Local port of the launcher; override with `E2E_V5_PORT` when it is taken. */
export function instancePort(): number {
  const raw = process.env.E2E_V5_PORT;
  if (!raw) return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`E2E_V5_PORT must be a TCP port, got '${raw}'`);
  }
  return port;
}

export function localOrigin(): string {
  return `http://127.0.0.1:${instancePort()}`;
}

const MAX_PORT = 65_535;

/** Local port of the launcher's control endpoints: the one after the app's. */
export function controlPort(): number {
  const port = instancePort() + 1;
  if (port > MAX_PORT) {
    throw new Error(`E2E_V5_PORT must leave the next port free for the control endpoints`);
  }
  return port;
}

/** The URL of a control endpoint, `path` starting with `/` (`/seed-day`, `/upstream`…). */
export function controlUrl(path: string): string {
  return `http://127.0.0.1:${controlPort()}${CONTROL_PREFIX}${path}`;
}

/**
 * The users of the simulated IdP. The IdP is shared by every spec, so each spec
 * names the user it needs in its own `beforeEach` (`signInAs`) and none relies
 * on what another one left behind.
 *
 * Ada is the user of the seeded accounts (GitHub, Supabase, Vercel, Gmail).
 */
/** The one project the mocked Vercel token is scoped to (`token-accounts.spec`). */
export const MOCK_VERCEL_PROJECT = 'prj_e2esite';

export const E2E_USER = { sub: 'idp|ada', email: 'ada@example.com', name: 'Ada' } as const;
/** A second user of the same IdP, who created nothing. */
export const E2E_OTHER_USER = { sub: 'idp|bob', email: 'bob@example.com', name: 'Bob' } as const;
/** Who the audit spec signs in as: their requests stay out of the other specs' inbox. */
export const E2E_AUDIT_USER = {
  sub: 'idp|grace',
  email: 'grace@example.com',
  name: 'Grace',
} as const;
/** Who "approve an action" signs in as: their requests stay out of the other specs' inbox. */
export const E2E_APPROVER_USER = {
  sub: 'idp|hedy',
  email: 'hedy@example.com',
  name: 'Hedy',
} as const;
/** Who the cutover smoke signs in as: they start with no account and no mission. */
export const E2E_CUTOVER_USER = {
  sub: 'idp|margaret',
  email: 'margaret@example.com',
  name: 'Margaret',
} as const;

/** Who the first-call path spec signs in as: nobody else uses her, she starts with nothing. */
export const E2E_FIRST_CALL_USER = {
  sub: 'idp|radia',
  email: 'radia@example.com',
  name: 'Radia',
} as const;

/**
 * The users spec's cast: Ines connected a GitHub account, Joan is added as one of its
 * users, Kay is added then deactivated, which leaves an account without user, and the
 * operator (the instance's admin rule names their email) gives it a user again. Ines and
 * Joan also meet in the team mission spec; Kay appears in no other spec.
 */
export const E2E_ACCOUNT_USER = {
  sub: 'idp|ines',
  email: 'ines@example.com',
  name: 'Ines',
} as const;
export const E2E_ADDED_USER = {
  sub: 'idp|joan',
  email: 'joan@example.com',
  name: 'Joan',
} as const;
/** Deactivated by the users spec: what she leaves behind touches no other spec. */
export const E2E_LAST_USER = {
  sub: 'idp|kay',
  email: 'kay@example.com',
  name: 'Kay',
} as const;
export const E2E_OPERATOR = { sub: 'idp|ops', email: 'ops@example.com', name: 'Ops' } as const;
/**
 * Who the layout spec signs in as, and the long data it is seeded with (`long-data`): every
 * name as long as a real one gets, and identifiers with no break inside (a page id of 48
 * characters). The other specs' data is short (`acme/app`, `Ada`): a page that only holds
 * short text when it is checked never shows what a long one does to it.
 */
export const E2E_LAYOUT_USER = {
  sub: 'idp|maximilienne',
  email: 'maximilienne-alexandrine.de-montmorency-laval@subsidiary-holdings.example.com',
  name: 'Maximilienne-Alexandrine de Montmorency-Laval',
} as const;
export const LONG_DATA = {
  mission:
    'Fiabilis FWD — migrate the billing workspace to the new ledger and keep the old exports readable',
  account: 'acme-platform-infrastructure (production, Europe West, billing and ledger)',
  repository: 'acme-platform-infrastructure/0942d24392f883d2ad61816f0680aa12f7c1e9b5a3d8c6e0',
  /** A branch of it, its name a commit hash with no break inside, as a release script names one. */
  branch: 'release0942d24392f883d2ad61816f0680aa12f7c1e9b5a3d8c6e0f1a2b3c4',
  /** Another, which no rule takes: the account page lists it in Unsorted. */
  unsortedBranch: 'hotfix0942d24392f883d2ad61816f0680aa12f7c1e9b5a3d8c6e0f1a2b3c4d5',
  agent: 'claude-code on maximilienne-macbook-pro-2026.local (worktree 261203-d7b7bf)',
} as const;
/** Who the platform-mission spec signs in as: what she connects changes no other spec's accounts. */
export const E2E_PLATFORM_USER = {
  sub: 'idp|frances',
  email: 'frances@example.com',
  name: 'Frances',
} as const;
/** Who the platform form's offer test signs in as: her Vaubaan account starts closed. */
export const E2E_PLATFORM_OFFER_USER = {
  sub: 'idp|grace',
  email: 'grace@example.com',
  name: 'Grace',
} as const;
/** Who the token-accounts spec signs in as: what she connects changes no other spec's accounts. */
export const E2E_TOKEN_USER = {
  sub: 'idp|lise',
  email: 'lise@example.com',
  name: 'Lise',
} as const;
/**
 * Who the labels spec signs in as: she owns one GitHub account of her own (`labels-scenario`),
 * labels it, writes its rules and a mission on it; no other spec meets her.
 */
export const E2E_LABELS_USER = {
  sub: 'idp|hedwige',
  email: 'hedwige@example.com',
  name: 'Hedwige',
} as const;
/** Who the auto-refresh spec signs in as: her one GitHub account was last refreshed long ago. */
export const E2E_REFRESH_USER = {
  sub: 'idp|katherine',
  email: 'katherine@example.com',
  name: 'Katherine',
} as const;
/** The bells spec's first user: she created its mission and connected its account. */
export const E2E_BELL_CREATOR = {
  sub: 'idp|emmy',
  email: 'emmy@example.com',
  name: 'Emmy',
} as const;
/** The bells spec's other user, added to Emmy's account. */
export const E2E_BELL_ADDED = {
  sub: 'idp|rosalind',
  email: 'rosalind@example.com',
  name: 'Rosalind',
} as const;

/**
 * The auto-refresh spec's token: the mocked GitHub lists one branch more of its repository
 * than its account knows, so opening the account shows the new one appear.
 */
export const MOCK_GITHUB_REFRESH = {
  token: `github_pat_11E2E00000000000000_${'c'.repeat(40)}`,
  account: 'katherine-org',
  repository: 'acme-refresh/app',
  known: 'main',
  appearing: 'feature/new-service',
} as const;

/**
 * The mocked GitHub behind the instance (`RootDeps.serviceFetch`): one fine-grained
 * token, for one repository (github 6.0.0: an account is one repository, its branches are
 * its items). `main` is the default branch; GitHub protects `main` and `release-1`.
 * Nothing here is a real account; the launcher answers every service request itself.
 */
export const MOCK_GITHUB = {
  /** Of the shape the plugin's field accepts; opens nothing anywhere. */
  token: `github_pat_11E2E00000000000000_${'a'.repeat(40)}`,
  account: 'ada-org',
  repository: 'acme/app',
  branches: [
    { name: 'main', protected: true },
    { name: 'feature/billing', protected: false },
    { name: 'release-1', protected: true },
  ],
} as const;

/** The item ref of a branch of the mocked repository: `acme/app:main`. */
export const mockBranchRef = (branch: string): string => `${MOCK_GITHUB.repository}:${branch}`;

/**
 * The git remote spec: a second token whose one repository is a real bare
 * repository served by `git http-backend` (`FakeGithubHost`), so that real
 * `git clone` / `git push` go through the instance to it. Nothing reaches
 * github.com.
 */
export const E2E_GIT = {
  token: `github_pat_11E2E00000000000000_${'b'.repeat(40)}`,
  repository: 'acme-git/app',
} as const;
