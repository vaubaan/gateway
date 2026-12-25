/**
 * What the demo instance contains on first load, created the way its users
 * would have created it: through the real sign-in, the real connect flows
 * (against the simulated services), the mission, account-user and group services,
 * the OAuth authorization server, and tool calls through the execution door.
 * Nothing is written to the store directly, so every state shown is one the
 * application itself can reach:
 *
 *   Alice (operator)  five accounts — a GitHub organisation, a second one
 *                     she uses with Carol, Upstash
 *                     Redis (databases labelled prod / staging), Resend (its
 *                     staging domain labelled by hand, the production one
 *                     not), Cloudflare DNS; Bob added as a user of
 *                     the first GitHub account; missions in every
 *                     state: active with a session of calls under two agent
 *                     labels, quota spent with an open claim, an open approval
 *                     request, revoked twice, prepared by her platform agent
 *                     (her Vaubaan account and its platform management mission);
 *                     a fresh mission with a small limit for the tour.
 *   Bob               a user of Alice's GitHub account and a mission issued within it.
 *   Carol             member of "GitHub admins"; a user of Alice's second GitHub
 *                     account; a Stripe account of her own (test and live), Alice
 *                     added as its user.
 *
 * Everything runs in the process, on the root's host-agnostic handlers
 * (`Request → Response`): no browser and no HTTP round trip to the pages.
 */
import { catalogOfPlugin } from '../../src/server/accounts/actions-catalog';
import { isSecondFactorStep, passSecondFactor } from '../support/auth/testing';

import { LOGIN_COOKIE, SESSION_COOKIE } from '../../src/server/auth';
import type { GatewayRoot } from '../../src/server/compose/root';
import type { Actor } from '../../src/server/accounts';
import type { MissionDraft } from '../../src/server/missions';
import type { AccountRecord, UserRecord } from '../../src/server/store/types';
import type { MacroActionTrustLevels } from '../../src/lib/missions/macro-actions';
import { heldBy, rightsAtTrustLevels, sortAccount, type RightSpec } from '../support/store/labels';
import { letReach } from '../support/missions/reach';
import type { DemoIdp } from './demo-idp';
import {
  ALICE,
  BOB,
  CAROL,
  CONTRACTORS_GROUP,
  GITHUB_ADMINS_GROUP,
  type DemoPerson,
} from './people';
import {
  DEMO_GITHUB_TOKENS,
  githubTokenFields,
  type DemoGithubToken,
  DEMO_REDIS_DATABASES,
  DEMO_RESEND_DOMAINS,
  type DemoServices,
} from './services';

const DAY_SECONDS = 86_400;
/** Quota of the tour's "exhaust it yourself" mission, and of the seeded exhausted one. */
export const SMALL_QUOTA = 3;
/** The user agent of the seeded agents' calls. */
const AGENT_USER_AGENT = 'claude-code/2.1 (demo seed)';
/** The named token of the seeded team mission: a machine with no account. */
export const CI_TOKEN_NAME = 'CI runner';
export const BOB_TOKEN_NAME = 'Bob laptop';

export interface SeedContext {
  readonly root: GatewayRoot;
  readonly idp: DemoIdp;
  readonly services: DemoServices;
}

export interface SeededMission {
  readonly id: string;
  readonly name: string;
  /** The mission token, shown once at issuance; the tour prints two of them. */
  readonly token: string;
}

export interface SeedSummary {
  /** Active mission of Alice with a session of calls: the tour's `tools/list` target. */
  readonly activeMission: SeededMission;
  /** Fresh mission of Alice with `SMALL_QUOTA` reads: the tour's quota loop. */
  readonly quotaMission: SeededMission;
  /** The repository the tour's quota loop reads: the web one, read sparingly. */
  readonly repository: { readonly owner: string; readonly repo: string };
  /** `<public_url>/r/<id>` of the open claim and of the open approval request. */
  readonly openClaimUrl: string;
  readonly openApprovalUrl: string;
  /** The gated call waiting for Alice's approval, to replay once she approved it. */
  readonly approval: {
    readonly mission: SeededMission;
    readonly tool: string;
    readonly arguments: Record<string, unknown>;
  };
  /** The GitHub account Alice adds Bob to, for the account-user steps of the tour. */
  readonly sharedAccount: { readonly id: string; readonly name: string };
  /**
   * The keys of the active mission (spec §7.9 bis): Bob reaches it and made his own
   * key; "CI runner" is a key Alice made. Both made calls, so the mission log and the
   * audit attribute them.
   */
  readonly team: {
    readonly mission: { readonly id: string; readonly name: string };
    /** Bob, who reaches the mission: a user of every account it holds. */
    readonly reacher: { readonly email: string };
    /** The named token, shown once to Alice when she created it. */
    readonly named: { readonly name: string; readonly token: string };
  };
  readonly counts: { readonly accounts: number; readonly missions: number };
}

interface SignedIn {
  readonly person: DemoPerson;
  readonly user: UserRecord;
  /** `<SESSION_COOKIE>=<id>`, as the browser would send it. */
  readonly cookie: string;
}

function fail(what: string, detail: unknown): never {
  throw new Error(
    `demo seed: ${what}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`,
  );
}

function cookieOf(response: Response, name: string): string {
  for (const header of response.headers.getSetCookie()) {
    const [pair = ''] = header.split(';');
    const [key, value] = pair.split('=');
    if (key?.trim() === name && value) return `${name}=${value.trim()}`;
  }
  return fail(`no ${name} cookie`, `${response.status} ${response.headers.get('location') ?? ''}`);
}

/** A right of a label: `quota` a day, sixty calls a minute. */
const demoRight = (quota: number, gate: 'auto' | 'approval' = 'auto'): RightSpec => ({
  gate,
  quota,
  periodSeconds: DAY_SECONDS,
});

class Seeder {
  private readonly origin: string;
  private rpcId = 0;

  constructor(private readonly ctx: SeedContext) {
    this.origin = ctx.root.config.publicUrl.href.replace(/\/$/, '');
  }

  /** The real sign-in: `/auth/login`, the IdP's consent for `person`, `/auth/callback/idp`. */
  async signIn(person: DemoPerson): Promise<SignedIn> {
    const { handlers, authenticator } = this.ctx.root.auth;
    const started = await handlers.loginStart(
      new Request(`${this.origin}/auth/login?return_to=/missions`),
    );
    const authorization = started.headers.get('location');
    if (!authorization) fail('sign-in did not start', started.status);
    const pending = cookieOf(started, LOGIN_COOKIE);
    const callback = this.ctx.idp.consent(new URL(authorization), person);
    let finished = await handlers.loginCallback(
      new Request(callback, { headers: { cookie: pending } }),
      'idp',
    );
    if (isSecondFactorStep(finished)) {
      // An administrator gives the gateway's own second factor, as their app would.
      const step = cookieOf(finished, LOGIN_COOKIE);
      finished = (await passSecondFactor(this.ctx.root, this.origin, step)) ?? finished;
    }
    const cookie = cookieOf(finished, SESSION_COOKIE);
    const principal = await authenticator.authenticate(new Headers({ cookie }));
    if (principal?.kind !== 'user') fail('sign-in produced no user session', person.email);
    return { person, user: principal.user, cookie };
  }

  /** The user, as a page builds the actor. */
  async actor(user: UserRecord): Promise<Actor> {
    return { user };
  }

  /** Pastes one of the simulated GitHub's fine-grained tokens. */
  async connectGithub(user: UserRecord, token: DemoGithubToken, name: string) {
    return this.connectWithKey(user, 'github', name, githubTokenFields(token));
  }

  async connectWithKey(
    user: UserRecord,
    service: string,
    name: string,
    fields: Record<string, string>,
  ): Promise<AccountRecord> {
    const actor = await this.actor(user);
    const result = await this.ctx.root.accounts.service.start(actor, service, {
      displayName: name,
      fields,
    });
    if (result.kind !== 'connected') fail(`${service} connect did not complete`, result.kind);
    return result.account;
  }

  /** A label's rights as a plugin's macro-actions give them at these trust levels. */
  rightsAt(service: string, levels: MacroActionTrustLevels): Record<string, RightSpec> {
    const plugin = this.ctx.root.registry.get(service);
    if (!plugin) fail(`the ${service} plugin is not registered`, service);
    return rightsAtTrustLevels(catalogOfPlugin(plugin.plugin), levels);
  }

  async issue(user: UserRecord, draft: MissionDraft): Promise<SeededMission> {
    const issued = await this.ctx.root.missions.service.issue(user, draft);
    if (!issued.ok) {
      fail(
        `mission "${draft.name}" refused`,
        issued.reason === 'refused' ? issued.preview.issues : issued.reason,
      );
    }
    return { id: issued.mission.id, name: draft.name, token: issued.token.secret };
  }

  /**
   * One `tools/call` through the execution door, as an agent holding the
   * mission token makes it. Returns the refusal (`error.data`) or `null`.
   */
  async call(
    mission: SeededMission,
    label: string,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const response = await this.ctx.root.execution.handlers.mcp(
      this.rpc(
        `${this.origin}/mcp`,
        mission.token,
        'tools/call',
        { name: tool, arguments: args },
        {
          'x-vaubaan-agent': label,
        },
      ),
    );
    const body = (await response.json()) as {
      result?: { isError?: boolean; content?: unknown };
      error?: { message?: string; data?: Record<string, unknown> };
    };
    if (body.error) {
      if (body.error.data && typeof body.error.data.code === 'string') return body.error.data;
      fail(`${tool} on "${mission.name}"`, body.error);
    }
    if (body.result?.isError) fail(`${tool} on "${mission.name}" failed upstream`, body.result);
    return null;
  }

  private rpc(
    url: string,
    bearer: string,
    method: string,
    params: Record<string, unknown>,
    headers: Record<string, string> = {},
  ): Request {
    this.rpcId += 1;
    return new Request(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'user-agent': AGENT_USER_AGENT,
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: this.rpcId, method, params }),
    });
  }

  /**
   * The user connects their Vaubaan account (one click) and issues the platform
   * management mission on it; an agent holding its key then issues a mission
   * through `vaubaan__issue_mission` on the execution door (ADR
   * platform-management-is-a-plugin-on-the-execution-door). The new mission
   * names the platform mission as the one that prepared it.
   */
  async issueThroughPlatform(human: SignedIn, draft: MissionDraft) {
    const actor = await this.actor(human.user);
    const started = await this.ctx.root.accounts.service.start(actor, 'vaubaan');
    if (started.kind !== 'connected') fail('the Vaubaan account', started);
    // The Vaubaan account in one label, with the rights its macro-actions give at these
    // levels: issuing and preparing run freely, stopping asks first.
    const platform = await this.issue(human.user, {
      name: 'Platform management',
      accounts: [
        heldBy(
          this.ctx.root.store,
          started.account.id,
          'all',
          this.rightsAt('vaubaan', {
            'vaubaan.read-setup': 'trusting',
            'vaubaan.read-missions': 'trusting',
            'vaubaan.mission-issue': 'trusting',
            'vaubaan.mission-rename': 'trusting',
            'vaubaan.mission-edit': 'trusting',
            'vaubaan.mission-key-rotate': 'trusting',
            'vaubaan.mission-revoke': 'careful',
          }),
        ),
      ],
    });
    const answered = await this.ctx.root.execution.handlers.mcp(
      this.rpc(
        `${this.origin}/mcp`,
        platform.token,
        'tools/call',
        { name: 'vaubaan__issue_mission', arguments: draft },
        { 'x-vaubaan-agent': 'planner' },
      ),
    );
    const body = (await answered.json()) as {
      result?: { isError?: boolean; structuredContent?: unknown };
      error?: unknown;
    };
    if (body.error || body.result?.isError) fail('vaubaan__issue_mission', body);
  }
}

export async function seedDemo(ctx: SeedContext): Promise<SeedSummary> {
  const { root } = ctx;
  const seeder = new Seeder(ctx);

  // ── People: the first sign-in of each is what creates the account ──────────
  const alice = await seeder.signIn(ALICE);
  const bob = await seeder.signIn(BOB);
  const carol = await seeder.signIn(CAROL);

  // ── Local groups, kept by the operator (Administration → Groups) ───────────
  const admins = await root.groups.service.create(alice.user.id, GITHUB_ADMINS_GROUP);
  await root.groups.service.addMember(alice.user.id, admins.id, alice.user.email);
  await root.groups.service.addMember(alice.user.id, admins.id, carol.user.email);
  const contractors = await root.groups.service.create(alice.user.id, CONTRACTORS_GROUP);
  await root.groups.service.addMember(alice.user.id, contractors.id, bob.user.email);

  // ── Alice's accounts ────────────────────────────────────────────────────
  // One GitHub account per repository, each with its own token.
  const [product, webToken, platform] = DEMO_GITHUB_TOKENS;
  if (!product || !webToken || !platform) {
    fail('the simulated GitHub has fewer than three tokens', 0);
  }
  const github = await seeder.connectGithub(alice.user, product, 'Acme app');
  // A mission may carry both: one call runs with the account of the repository it names.
  const webGithub = await seeder.connectGithub(alice.user, webToken, 'Acme web');
  const platformGithub = await seeder.connectGithub(
    alice.user,
    platform,
    'Acme platform terraform',
  );
  await root.accounts.service.addUser(
    await seeder.actor(alice.user),
    platformGithub.id,
    carol.user.email,
  );

  const redis = await seeder.connectWithKey(alice.user, 'upstash-redis', 'Acme cache', {
    email: ALICE.email,
    api_key: 'demo-upstash-management-key',
  });
  const [prodCache, stagingCache] = DEMO_REDIS_DATABASES;
  // Alice sorts her databases: production is read only, staging takes writes.
  const cacheReads = {
    'upstash-redis.read-database-metadata': demoRight(50),
    'upstash-redis.read-data': demoRight(500),
  };
  sortAccount(root.store, redis.id, {
    level: 'database',
    labels: {
      prod: { when: [`identifier ${prodCache.database_id}`], rights: cacheReads },
      staging: {
        when: [`identifier ${stagingCache.database_id}`],
        rights: { ...cacheReads, 'upstash-redis.write-data': demoRight(100) },
      },
    },
  });

  // The production sending domain keeps no label: a label is a user's to give.
  const resend = await seeder.connectWithKey(alice.user, 'resend', 'Acme transactional mail', {
    api_key: 're_demo_AcmeTransactionalMail',
  });
  sortAccount(root.store, resend.id, {
    labels: { staging: { level: 'sending-domain', when: [`name ${DEMO_RESEND_DOMAINS[1].name}`] } },
  });

  const cloudflare = await seeder.connectWithKey(alice.user, 'cloudflare-dns', 'Acme DNS', {
    api_token: 'demo-cloudflare-token-0123456789',
  });

  // ── Carol: a Stripe account of her own, Alice added as a user ──────────────────
  const stripe = await seeder.connectWithKey(carol.user, 'stripe', 'Acme billing', {
    test_key: 'sk_test_demoAcmeBilling',
    live_key: 'sk_live_demoAcmeBilling',
  });
  await root.accounts.service.addUser(await seeder.actor(carol.user), stripe.id, alice.user.email);

  // ── Alice's GitHub account, Bob added as a user ────────────────────────────────
  await root.accounts.service.addUser(await seeder.actor(alice.user), github.id, bob.user.email);

  // ── Alice sorts her GitHub accounts into labels, each with its rights ──────
  // A mission picks labels; it reaches the branches the account's rules put in them, with
  // the rights a user gave each (ADR each-label-carries-its-rights-a-mission-picks-labels).
  const [owner = '', repo = ''] = product.repository.split('/');
  const repository = { owner, repo };
  const [webOwner = '', webRepo = ''] = webToken.repository.split('/');
  const webRepository = { owner: webOwner, repo: webRepo };
  const branch = 'feature/billing-page';
  // Each label decides its level (github 7.0.0): a branch label its branches' code, pushes and
  // merges; root the repository as a whole (lists, the branch list, pull requests, comments).
  const workRights = {
    'github.read-code': demoRight(500),
    'github.feature-branch-write': demoRight(100),
    'github.create-pr': demoRight(10),
  };
  sortAccount(root.store, github.id, {
    // The account lists its repository, the root, and its branches: the labels hold branches.
    level: 'branch',
    labels: {
      // The default branch: reads and pull requests into it run freely, a merge asks first
      // (a write on a protected branch, github 9.0.0), and nothing else is given on it (no push).
      main: {
        when: ['identifier *:main'],
        rights: {
          'github.read-code': demoRight(500),
          'github.create-pr': demoRight(10),
          'github.protected-branch-write': demoRight(10, 'approval'),
        },
      },
      // Release branches are only read: the hotfix mission merges one into main, and reads
      // the code it merges (risk model §2.1); nothing else is given on them.
      hotfix: { when: ['name release/*'], rights: { 'github.read-code': demoRight(50) } },
      // Every other branch, now and later: the day-to-day work.
      work: { when: ['name *'], rights: workRights },
    },
    // The repository as a whole: lists, the branch list, pull requests, comments; no release.
    account: {
      'github.read-meta': demoRight(500),
      'github.read-repository': demoRight(500),
      'github.pr-write': demoRight(10),
      'github.comment-write': demoRight(50),
    },
  });
  // The web repository is read sparingly: a few file reads a day.
  sortAccount(root.store, webGithub.id, {
    // The account lists its repository, the root, and its branches: the labels hold branches.
    level: 'branch',
    labels: {
      sparing: { when: ['name *'], rights: { 'github.read-code': demoRight(SMALL_QUOTA) } },
    },
    account: {
      'github.read-meta': demoRight(50),
      'github.read-repository': demoRight(50),
    },
  });
  const pick = (account: AccountRecord, ...labels: string[]) => ({
    account_id: account.id,
    labels,
  });

  // ── Alice's missions ───────────────────────────────────────────────────────
  // Finished: revoked once its work was done (a mission has no end of its own).
  const finished = await seeder.issue(alice.user, {
    name: 'Migration dry-run (finished)',
    accounts: [pick(github, 'work', '*root')],
  });
  await root.missions.service.revoke(alice.user, finished.id);

  const active = await seeder.issue(alice.user, {
    name: 'Ship the billing page',
    accounts: [pick(github, 'main', 'work', '*root'), pick(redis, 'staging')],
  });

  const exhausted = await seeder.issue(alice.user, {
    name: 'Nightly dependency audit',
    accounts: [pick(webGithub, 'sparing', '*root')],
  });

  // It merges its hotfix (#128) into main, so it reads the branch #128 merges.
  const gated = await seeder.issue(alice.user, {
    name: 'Release 2.4 hotfix',
    accounts: [pick(github, 'main', 'hotfix', '*root')],
  });

  // SDK 6: the account lists its root and its zones; the label holds zones.
  sortAccount(root.store, cloudflare.id, {
    level: 'zone',
    labels: {
      zones: {
        when: ['name *'],
        rights: seeder.rightsAt('cloudflare-dns', {
          'cloudflare-dns.read-zone-metadata': 'trusting',
          'cloudflare-dns.read-records': 'trusting',
          'cloudflare-dns.export-zone-file': 'trusting',
          'cloudflare-dns.record-write': 'trusting',
          'cloudflare-dns.cache-purge': 'trusting',
        }),
      },
    },
  });
  const revoked = await seeder.issue(alice.user, {
    name: 'Spike: move the status page DNS',
    accounts: [pick(cloudflare, 'zones')],
  });
  await root.missions.service.revoke(alice.user, revoked.id);

  const quota = await seeder.issue(alice.user, {
    name: 'Tour: a small limit to reach',
    accounts: [pick(webGithub, 'sparing', '*root')],
  });

  // ── A session of work on the active mission, by two labelled agents ───────
  const work: [string, string, Record<string, unknown>][] = [
    ['planner', 'github__list_branches', { ...repository }],
    ['planner', 'github__list_pull_requests', { ...repository, state: 'open' }],
    ['planner', 'github__list_issues', { ...repository, state: 'open' }],
    ['planner', 'github__get_file_contents', { ...repository, path: 'README.md' }],
    ['coder', 'github__get_file_contents', { ...repository, path: 'src/billing/page.tsx' }],
    ['coder', 'github__list_commits', { ...repository, sha: branch }],
    [
      'coder',
      'github__create_or_update_file',
      {
        ...repository,
        branch,
        path: 'src/billing/totals.ts',
        message: 'Add invoice totals',
        content: 'export const total = (lines: number[]) => lines.reduce((a, b) => a + b, 0);\n',
      },
    ],
    [
      'coder',
      'github__create_pull_request',
      { ...repository, head: branch, base: 'main', title: 'Add the billing page' },
    ],
    [
      'coder',
      'github__add_issue_comment',
      { ...repository, issue_number: 77, body: 'Fixed by #132.' },
    ],
    [
      'coder',
      'upstash_redis__get',
      { databaseId: stagingCache.database_id, key: 'feature:billing-page' },
    ],
    [
      'coder',
      'upstash_redis__set',
      { databaseId: stagingCache.database_id, key: 'feature:billing-page', value: 'on' },
    ],
  ];
  for (const [label, tool, args] of work) {
    const refusal = await seeder.call(active, label, tool, args);
    if (refusal) fail(`${tool} was refused on the active mission`, refusal);
  }
  // A call outside the mission's risks, refused and audited: the mission log page shows it.
  await seeder.call(active, 'coder', 'github__create_release', {
    ...repository,
    tag_name: 'v2.0.0',
    name: 'Billing',
  });

  // ── More keys on that mission: Bob's, and one for the CI ─────────────────
  // Bob reaches the mission (a user of its accounts) and makes his own key; Alice makes a
  // key for the CI. All three draw from the mission's one budget, and each call below is
  // attributed to the name of its key.
  const { tokens } = root.missions;
  await letReach(root.store, active.id, bob.user.id);
  const bobs = await tokens.createToken(bob.user, active.id, BOB_TOKEN_NAME);
  if (!bobs.ok) fail('Bob making his key', bobs.reason);
  const ci = await tokens.createToken(alice.user, active.id, CI_TOKEN_NAME);
  if (!ci.ok) fail('creating the named token', ci.reason);
  const asBob = { ...active, token: bobs.token.secret };
  const asCi = { ...active, token: ci.token.secret };
  await seeder.call(asBob, 'reviewer', 'github__list_branches', repository);
  await seeder.call(asBob, 'reviewer', 'github__get_file_contents', {
    ...repository,
    path: 'README.md',
  });
  await seeder.call(asCi, 'pipeline', 'github__list_branches', repository);

  // ── The quota spent, then one call too many: an open claim ────────────────
  let claim: Record<string, unknown> | null = null;
  for (let read = 0; read <= SMALL_QUOTA; read += 1) {
    claim = await seeder.call(exhausted, 'auditor', 'github__get_file_contents', {
      ...webRepository,
      path: 'package.json',
    });
  }
  if (claim?.code !== 'limit-reached' || typeof claim.request_url !== 'string') {
    fail('the exhausted mission did not open a claim', claim);
  }

  // ── A gated action: an open approval request showing its arguments ────────
  await seeder.call(gated, 'release-bot', 'github__list_pull_requests', { ...repository });
  const merge = {
    tool: 'github__merge_pull_request',
    arguments: {
      ...repository,
      pull_number: 128,
      head: 'release/2.4-hotfix',
      base: 'main',
      merge_method: 'squash',
    },
  };
  const approval = await seeder.call(gated, 'release-bot', merge.tool, merge.arguments);
  if (approval?.code !== 'approval-required' || typeof approval.request_url !== 'string') {
    fail('the gated merge did not ask for approval', approval);
  }

  // ── A mission prepared by Alice's platform agent, through her Vaubaan account ─
  await seeder.issueThroughPlatform(alice, {
    name: 'Fix the flaky checkout test',
    accounts: [pick(github, 'main', 'work', '*root')],
  });

  // ── Bob: a mission within the account he was added to ───────────────────────────
  const bobMission = await seeder.issue(bob.user, {
    name: 'Review the app pull requests',
    accounts: [pick(github, 'main', '*root')],
  });
  await seeder.call(bobMission, 'reviewer', 'github__list_pull_requests', { ...repository });
  await seeder.call(bobMission, 'reviewer', 'github__get_pull_request', {
    ...repository,
    pull_number: 131,
  });

  const aliceActor = await seeder.actor(alice.user);
  return {
    activeMission: active,
    quotaMission: quota,
    repository: webRepository,
    openClaimUrl: claim.request_url,
    openApprovalUrl: approval.request_url,
    approval: { mission: gated, ...merge },
    sharedAccount: { id: github.id, name: github.displayName },
    team: {
      mission: { id: active.id, name: active.name },
      reacher: { email: bob.user.email },
      named: { name: CI_TOKEN_NAME, token: ci.token.secret },
    },
    counts: {
      accounts: (await root.accounts.service.listFor(aliceActor)).length,
      missions: (await root.missions.service.list(alice.user)).length,
    },
  };
}
