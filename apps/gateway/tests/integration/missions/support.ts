/**
 * An ephemeral instance for the mission tests: the real composition root on
 * the `:memory:` store, with the plugins the image ships (their catalogs and
 * macro-actions are what issuance is about) and accounts seeded straight through
 * the repositories. Shared by the vitest integration suite and the Playwright
 * launcher.
 */
import { SESSION_COOKIE } from '../../../src/server/auth';
import { buildRoot, type GatewayRoot, type RootDeps } from '../../../src/server/compose/root';
import { memoryStoreDeps } from '../../support/compose/testing';
import { loadInstanceConfig } from '../../../src/server/config';
import { validEnv } from '../../support/config/testing';
import { syncGithubBranches } from '../../support/accounts/github';
import { seedAccount, type SeededAccount } from '../../support/missions/testing';
import type { UserRecord } from '../../../src/server/store/types';

export const PUBLIC_URL = 'https://gateway.example.com';

export interface TestInstanceOptions {
  readonly publicUrl?: string;
  readonly deps?: RootDeps;
  readonly env?: Record<string, string | undefined>;
}

/** The `RootDeps` of a test instance: fake configuration, `:memory:` store, shipped plugins. */
export function testRootDeps(options: TestInstanceOptions = {}): RootDeps {
  return {
    loadConfig: () =>
      loadInstanceConfig({
        env: validEnv({ VAUBAAN_PUBLIC_URL: options.publicUrl ?? PUBLIC_URL, ...options.env }),
      }),
    logWrite: () => undefined,
    ...memoryStoreDeps,
    ...options.deps,
  };
}

export async function buildTestRoot(options: TestInstanceOptions = {}): Promise<GatewayRoot> {
  return buildRoot(testRootDeps(options));
}

export interface SeededInstance {
  readonly ada: UserRecord;
  readonly bob: UserRecord;
  readonly github: SeededAccount;
  readonly supabase: SeededAccount;
  readonly vercel: SeededAccount;
  readonly gmail: SeededAccount;
}

export const ADA = {
  issuer: 'http://idp.test',
  subject: 'idp|ada',
  email: 'ada@example.com',
  displayName: 'Ada',
} as const;
export const BOB = {
  issuer: 'http://idp.test',
  subject: 'idp|bob',
  email: 'bob@example.com',
  displayName: 'Bob',
} as const;

/**
 * Ada owns four accounts: GitHub, Supabase (a staging and a prod project), Vercel (two
 * projects, no label: the plugin derives the env from the call) and Gmail (no resource). Bob
 * owns nothing. GitHub by default holds three refs stored without a type, as a gateway before
 * github 6.0.0 stored them: no label's rule catches them, so a test on what a label reaches
 * passes `options.github`, one repository and its branches as github 6.0.0 discovers them.
 *
 * `issuer` is the `iss` of the identity provider the seeded people will sign in
 * through, when it is not the default test IdP: a user is `(issuer, subject)`,
 * and Ada signing in from another issuer would be somebody else.
 */
export async function seedInstance(
  root: GatewayRoot,
  issuer: string = ADA.issuer,
  options: { readonly github?: SeedGithubRepository } = {},
): Promise<SeededInstance> {
  const { store } = root;
  const ada = await store.users.upsertFromIdp({ ...ADA, issuer });
  const bob = await store.users.upsertFromIdp({ ...BOB, issuer });
  const firstUserId = ada.id;
  const github = options.github
    ? await seedGithubRepository(store, firstUserId, options.github)
    : await seedAccount(store, {
        service: 'github',
        firstUserId,
        displayName: 'acme-org',
        resources: [
          { ref: 'acme/app', displayName: 'acme/app' },
          { ref: 'acme/web', displayName: 'acme/web' },
          { ref: 'acme/infra', displayName: 'acme/infra' },
        ],
      });
  const supabase = await seedAccount(store, {
    service: 'supabase',
    firstUserId,
    displayName: 'Acme Supabase',
    level: 'project',
    resources: [
      { ref: 'stgprojectref', displayName: 'app-staging', env: 'staging' },
      { ref: 'prdprojectref', displayName: 'app-prod', env: 'prod' },
    ],
  });
  const vercel = await seedAccount(store, {
    service: 'vercel',
    firstUserId,
    displayName: 'Acme Vercel',
    level: 'project',
    resources: [
      { ref: 'prj_app', displayName: 'app' },
      { ref: 'prj_web', displayName: 'web' },
    ],
  });
  const gmail = await seedAccount(store, {
    service: 'gmail',
    firstUserId,
    displayName: 'ops mailbox',
    resources: [],
  });
  return { ada, bob, github, supabase, vercel, gmail };
}

/** Ada's GitHub account as github 6.0.0 serves it: one repository, its branches as items. */
export interface SeedGithubRepository {
  /** `owner/repo`. */
  readonly repository: string;
  /** Its branches, the first the default one. */
  readonly branches: readonly string[];
  readonly protectedBranches?: readonly string[];
}

async function seedGithubRepository(
  store: GatewayRoot['store'],
  firstUserId: string,
  input: SeedGithubRepository,
): Promise<SeededAccount> {
  const { account } = await seedAccount(store, {
    service: 'github',
    firstUserId,
    displayName: 'acme-org',
    resources: [],
  });
  await store.accounts.setMetadata(account.id, { fields: { repository: input.repository } });
  await syncGithubBranches(store, account.id, input.repository, input.branches, {
    protectedBranches: input.protectedBranches,
  });
  return {
    account: (await store.accounts.getById(account.id)) ?? account,
    resources: await store.accounts.listResources(account.id),
  };
}

/** Headers of a same-origin browser request carrying the user's session. */
export async function sessionHeaders(
  root: GatewayRoot,
  user: UserRecord,
  extra: Record<string, string> = {},
): Promise<Headers> {
  const session = await root.auth.sessions.create({
    kind: 'user',
    userId: user.id,
    login: { email: user.email, groups: [] },
  });
  return new Headers({
    cookie: `${SESSION_COOKIE}=${session.id}`,
    origin: root.config.publicUrl.origin,
    'content-type': 'application/json',
    ...extra,
  });
}
