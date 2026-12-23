/**
 * Rig of the git remote's integration tests: the real composition root with
 * the shipped GitHub plugin, a `FakeGithubHost` behind `RootDeps.serviceFetch`,
 * the git door served on a local listener, and the real `git` client.
 *
 * Nothing reaches github.com. The agent's side runs git with an empty
 * configuration and the setup kit's credential helper: the key is read from
 * `VAUBAAN_MISSION_TOKEN`, never written anywhere.
 */
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { githubPlugin } from '@vaubaan/plugin-github';
import { parseReceivePackResult } from '@vaubaan/plugin-sdk/git';
import type { MissionPolicyEntry } from '@vaubaan/shared';

import { createGithubAccount, syncGithubBranches } from '../../support/accounts/github';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import type { MacroActionTrustLevels } from '../../../src/lib/missions/macro-actions';
import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import type { AccountRecord } from '../../../src/server/store/types';
import {
  keepMainApart,
  withBranchCreate,
  MAIN_LABEL,
  portedRights,
  rightsAtTrustLevels,
  rightsOfLines,
  rightsOfType,
  sortAccount,
  type LabelSpec,
  type RightSpec,
} from '../../support/store/labels';
import { FakeGithubHost, isolatedGitEnv } from './fake-github-host';

/** The fine-grained token of Ada's GitHub account, accepted by the host with every permission. */
export const ACCOUNT_TOKEN = 'github_pat_11AAAAAAA0GITRIG_0123456789abcdefghijklmnopqrstuv';
export const REPOSITORY = 'acme/app';
export const OTHER_REPOSITORY = 'acme/lib';
/** The label of each rig account that every branch carries, now and later (`*`). */
export const EVERY_BRANCH = 'every-branch';
/** A repository created on GitHub without a README: no ref at all. */
export const EMPTY_REPOSITORY = 'acme/fresh';
/** A second one, for the empty initial commit (`acme/fresh` gets a branch in another test). */
export const BLANK_REPOSITORY = 'acme/blank';
/**
 * What the former `developer` preset stood for: read and propose at Trusting
 * (push and pull requests run freely, a force-push or a branch delete asks
 * first), administer at Trusting (a workflow file write asks first). Since
 * github 7.0.0 each sits at its level: the branch's groups and their root
 * halves (reading the repository, a clone included; discussing; its secrets).
 */
export const DEVELOPER_TRUST_LEVELS: Readonly<Record<string, string>> = {
  // The 5.x group `read`.
  'github.read-code': 'trusting',
  // `read-repository`.
  'github.read-meta': 'trusting',
  'github.read-repository': 'trusting',
  // `propose` (its `feature-branch-write` is SDK 6's `branch-write`, which `keepMainApart` keeps
  // off main).
  'github.branch-write': 'trusting',
  'github.git-push': 'trusting',
  'github.bulk-file-write': 'trusting',
  'github.create-pr': 'trusting',
  'github.branch-delete': 'trusting',
  'github.force-push': 'trusting',
  // `discuss`.
  'github.pr-write': 'trusting',
  'github.comment-write': 'trusting',
  'github.label-write': 'trusting',
  'github.issue-write': 'trusting',
  // `administer`.
  'github.branch-protection-write': 'trusting',
  'github.workflow-write-via-file': 'trusting',
  // `administer-repository`.
  'github.secret-write': 'trusting',
  'github.secret-delete': 'trusting',
  'github.variable-write': 'trusting',
  'github.variable-delete': 'trusting',
};

/**
 * The rights a branch label holds: those of github's `branch` type (risk model §4.7: a label
 * offers the actions of its type; the repository's go on the built-in root, `ofRepository`).
 * A right of neither type is a fixture error and throws.
 */
export function ofBranch(rights: Readonly<Record<string, RightSpec>>): Record<string, RightSpec> {
  const branch = rightsOfType(rights, githubPlugin, 'branch');
  const repository = rightsOfType(rights, githubPlugin, 'root');
  const homeless = Object.keys(portedRights(rights)).filter(
    (id) => !(id in branch) && !(id in repository),
  );
  if (homeless.length > 0) {
    throw new Error(`rights of no github type: ${homeless.join(', ')}`);
  }
  return branch;
}

/** The rights the built-in root (the repository) holds: those of github's root type. */
export function ofRepository(
  rights: Readonly<Record<string, RightSpec>>,
): Record<string, RightSpec> {
  return rightsOfType(rights, githubPlugin, 'root');
}

/** The inline credential helper of the setup kit: the key comes from the environment. */
export const KIT_CREDENTIAL_HELPER =
  '!f() { echo username=mission; echo "password=$VAUBAAN_MISSION_TOKEN"; }; f';

export interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface GitRig extends ExecutionInstance {
  readonly host: FakeGithubHost;
  /** The account of `REPOSITORY`; each repository has its own (github 6.0.0). */
  readonly github: AccountRecord;
  /** `http://127.0.0.1:<port>/git/github/` — the remote base the agent uses. */
  readonly remoteBase: string;
  readonly logs: string[];
  remote(repository?: string): string;
  /** A mission on the GitHub account: macro-actions at their trust levels, or an explicit policy. */
  mission(input: {
    readonly trustLevels?: Readonly<Record<string, string>>;
    readonly policy?: readonly MissionPolicyEntry[];
    readonly repositories?: readonly string[];
  }): Promise<IssuedMission>;
  /**
   * A draft account with these rights on every branch and on the repository (labels
   * `every-branch` and "account"), for a test that issues its own mission.
   */
  onEveryBranch(
    account: AccountRecord,
    composition: Readonly<Record<string, string>> | readonly MissionPolicyEntry[],
  ): Promise<{ readonly account_id: string; readonly labels: readonly string[] }>;
  /** A draft account of the Depot with these lines on every space (label `all`). */
  onDepot(lines: readonly MissionPolicyEntry[]): {
    readonly account_id: string;
    readonly labels: readonly string[];
  };
  /** Another account of `REPOSITORY`, whose token holds only `permissions`. */
  tokenHolding(
    token: string,
    permissions: Readonly<Record<string, string>>,
  ): Promise<AccountRecord>;
  /** A mission on another account, from macro-actions at their trust levels or an explicit policy. */
  missionOn(
    account: AccountRecord,
    composition: Readonly<Record<string, string>> | readonly MissionPolicyEntry[],
  ): Promise<IssuedMission>;
  /** The agent's git: `key` in `VAUBAAN_MISSION_TOKEN`, nothing else configured. */
  git(
    cwd: string,
    args: readonly string[],
    key: string | null,
    extraConfig?: Record<string, string>,
  ): Promise<GitResult>;
  /**
   * A push git would never send: `body` (a command list, then a pack) posted
   * as it is to the door, the key as the Basic password. The report is read
   * without side-band (ask only `report-status`).
   */
  rawPush(
    key: string,
    body: Uint8Array | ReadableStream<Uint8Array>,
    repository?: string,
  ): Promise<RawPushAnswer>;
  /** A pack of `revs` (`git pack-objects --revs` syntax: `<sha>`, `^<sha>`) from a working copy. */
  packOf(cwd: string, revs: readonly string[]): Promise<Uint8Array>;
  /** A fresh directory for a clone. */
  workdir(): string;
  /**
   * What a discovery of `repository` would record now: these branches, on every account of it
   * (a mission's resources). A branch pushed at GitHub outside any mission is a source a push
   * may read only once discovery lists it (risk model §2.1, `provenance`).
   */
  discover(repository: string, branches: readonly string[]): Promise<void>;
}

export interface RawPushAnswer {
  readonly status: number;
  /** The `ERR` line of a refused request, if any. */
  readonly err: string | null;
  readonly unpack: string | null;
  readonly refs: ReadonlyMap<string, { ok: true } | { ok: false; error: string }>;
}

export interface GitRigOptions {
  readonly env?: Record<string, string>;
}

export async function openGitRig(options: GitRigOptions = {}): Promise<GitRig> {
  const host = await FakeGithubHost.start();
  await host.createRepository(REPOSITORY);
  await host.createRepository(OTHER_REPOSITORY);
  await host.createEmptyRepository(EMPTY_REPOSITORY);
  await host.createEmptyRepository(BLANK_REPOSITORY);
  const logs: string[] = [];
  const instance = await executionInstance({
    plugins: [githubPlugin],
    env: {
      VAUBAAN_LOG_LEVEL: 'debug',
      ...options.env,
    },
    deps: { serviceFetch: host.fetch, logWrite: (_level, text) => logs.push(text) },
  });
  const { store } = instance.root;
  host.acceptToken(ACCOUNT_TOKEN, { metadata: 'read', contents: 'write', workflows: 'write' });
  // One account per repository (github 6.0.0), all on Ada's token. Each holds the branches
  // its repository has; a mission's label catches every branch of it, now and later, so a
  // branch discovery has not listed yet is pushed too.
  const accounts = new Map<string, AccountRecord>();
  /** What each account was made of, so a sibling of it can be made alike. */
  const origins = new Map<
    string,
    { repository: string; token: string; branches: readonly string[] }
  >();
  const repositoryAccount = async (
    repository: string,
    token: string,
    branches: readonly string[],
  ): Promise<AccountRecord> => {
    const account = await createGithubAccount(store, {
      firstUserId: instance.ada.id,
      displayName: `${repository} (${token.slice(-6)})`,
      token,
      repository,
      branches: [],
    });
    if (branches.length > 0) await syncGithubBranches(store, account.id, repository, branches);
    origins.set(account.id, { repository, token, branches });
    return account;
  };
  for (const repository of [REPOSITORY, OTHER_REPOSITORY]) {
    accounts.set(repository, await repositoryAccount(repository, ACCOUNT_TOKEN, ['main']));
  }
  for (const repository of [EMPTY_REPOSITORY, BLANK_REPOSITORY]) {
    accounts.set(repository, await repositoryAccount(repository, ACCOUNT_TOKEN, []));
  }
  const github = accounts.get(REPOSITORY)!;
  const catalog = catalogOfPlugin(instance.root.registry.get('github')!.plugin);
  /**
   * The account's labels for a mission with these rights (ADR
   * each-label-carries-its-rights-a-mission-picks-labels): `every-branch` holds every branch,
   * now and later, and the built-in "account" the repository-wide calls; both carry the
   * rights, so the mission may do on the repository what it may do on a branch.
   */
  //
  // A label's rights are the account's: two missions on one repository with other rights hold
  // two accounts of it, as two people would. The first rights asked of an account set its
  // labels; other rights get a sibling account of the same repository and token.
  const rightsKeyOf = new Map<string, string>();
  const siblings = new Map<string, AccountRecord>();
  const everyBranch = async (
    account: AccountRecord,
    rights: Record<string, RightSpec>,
  ): Promise<{ readonly account_id: string; readonly labels: readonly string[] }> => {
    const key = JSON.stringify(rights);
    let target = account;
    const held = rightsKeyOf.get(account.id);
    if (held !== undefined && held !== key) {
      const origin = origins.get(account.id);
      if (!origin) throw new Error(`no origin for account ${account.id}`);
      const siblingKey = `${account.id}|${key}`;
      target =
        siblings.get(siblingKey) ??
        (await repositoryAccount(origin.repository, origin.token, origin.branches));
      siblings.set(siblingKey, target);
    }
    if (rightsKeyOf.get(target.id) !== key) {
      // Each label keeps its type's rights (risk model §4.7): the branch labels the branch
      // actions, the built-in root, which the mission picks too, the repository's.
      const labels: Record<string, LabelSpec> = Object.fromEntries(
        Object.entries(keepMainApart(rights, EVERY_BRANCH)).map(([name, label]) => [
          name,
          { ...label, rights: ofBranch(label.rights ?? {}) },
        ]),
      );
      sortAccount(store, target.id, {
        labels,
        account: ofRepository(withBranchCreate(rights)),
      });
      rightsKeyOf.set(target.id, key);
    }
    return { account_id: target.id, labels: [MAIN_LABEL, EVERY_BRANCH, '*root'] };
  };
  const rightsOf = (
    composition: Readonly<Record<string, string>> | readonly MissionPolicyEntry[],
  ) =>
    isPolicy(composition)
      ? rightsOfLines(composition)
      : rightsAtTrustLevels(catalog, composition as MacroActionTrustLevels);

  const server = await serve(instance.root.git.handle);
  const port = (server.address() as AddressInfo).port;
  const remoteBase = `http://127.0.0.1:${port}/git/github/`;
  const scratch: string[] = [];
  const home = mkdtempSync(join(tmpdir(), 'vaubaan-git-agent-home-'));
  scratch.push(home);

  const rig: GitRig = {
    ...instance,
    host,
    github,
    remoteBase,
    logs,
    remote: (repository = REPOSITORY) => `${remoteBase}${repository}.git`,
    async mission(input) {
      const repositories = input.repositories ?? [REPOSITORY];
      const issued = await instance.root.missions.service.issue(instance.ada, {
        name: 'Develop acme/app with git',
        accounts: await Promise.all(
          repositories.map((repository) => {
            const account = accounts.get(repository);
            if (!account) throw new Error(`no account for ${repository}`);
            return everyBranch(account, rightsOf(input.trustLevels ?? input.policy ?? []));
          }),
        ),
      });
      if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
      return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
    },
    onEveryBranch: (account, composition) => everyBranch(account, rightsOf(composition)),
    onDepot(lines) {
      sortAccount(store, instance.account.id, {
        labels: { all: { when: ['name *'], rights: rightsOfLines(lines) } },
      });
      return { account_id: instance.account.id, labels: ['all'] };
    },
    async tokenHolding(token, permissions) {
      host.acceptToken(token, permissions);
      return repositoryAccount(REPOSITORY, token, ['main']);
    },
    async missionOn(account, composition) {
      const issued = await instance.root.missions.service.issue(instance.ada, {
        name: `On ${account.displayName}`,
        accounts: [await everyBranch(account, rightsOf(composition))],
      });
      if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
      return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
    },
    async rawPush(key, body, repository = REPOSITORY) {
      const response = await fetch(`${remoteBase}${repository}.git/git-receive-pack`, {
        method: 'POST',
        headers: {
          authorization: `Basic ${Buffer.from(`mission:${key}`).toString('base64')}`,
          'content-type': 'application/x-git-receive-pack-request',
        },
        body,
        duplex: 'half',
      } as RequestInit);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const text = new TextDecoder().decode(bytes);
      const err = /ERR ([^\n]*)/.exec(text)?.[1] ?? null;
      if (err !== null || bytes.length === 0) {
        return { status: response.status, err, unpack: null, refs: new Map() };
      }
      const report = parseReceivePackResult(bytes, false);
      return { status: response.status, err: null, unpack: report.unpack, refs: report.refs };
    },
    async packOf(cwd, revs) {
      return new Promise((resolve, reject) => {
        const child = spawn('git', ['pack-objects', '--stdout', '--revs', '-q'], {
          cwd,
          env: isolatedGitEnv(home),
        });
        const out: Buffer[] = [];
        child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
        child.on('error', reject);
        child.on('close', (code) =>
          code === 0
            ? resolve(new Uint8Array(Buffer.concat(out)))
            : reject(new Error(`pack-objects ${code}`)),
        );
        child.stdin.end(`${revs.join('\n')}\n`);
      });
    },
    git: (cwd, args, key, extraConfig = {}) => runGit(cwd, args, home, key, extraConfig),
    async discover(repository, branches) {
      for (const [id, origin] of origins) {
        if (origin.repository !== repository) continue;
        await syncGithubBranches(store, id, repository, branches);
        origins.set(id, { ...origin, branches });
      }
    },
    workdir() {
      const dir = mkdtempSync(join(tmpdir(), 'vaubaan-git-agent-'));
      scratch.push(dir);
      return dir;
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await instance.close();
      await host.close();
      for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
    },
  };
  return rig;
}

/** Run the agent's git with an empty configuration, the kit's helper, and the key in the environment. */
function runGit(
  cwd: string,
  args: readonly string[],
  home: string,
  key: string | null,
  extraConfig: Record<string, string>,
): Promise<GitResult> {
  const config: Record<string, string> = {
    'credential.helper': KIT_CREDENTIAL_HELPER,
    'user.name': 'Agent',
    'user.email': 'agent@example.com',
    'init.defaultBranch': 'main',
    'advice.detachedHead': 'false',
    ...extraConfig,
  };
  const entries = Object.entries(config);
  const env: NodeJS.ProcessEnv = {
    ...isolatedGitEnv(home),
    GIT_CONFIG_COUNT: String(entries.length),
    ...(key !== null ? { VAUBAAN_MISSION_TOKEN: key } : {}),
  };
  entries.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  return new Promise((resolve) => {
    execFile(
      'git',
      [...args],
      { cwd, env, timeout: 120_000, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

/** The door on a local listener: Node's request as a fetch `Request`, the body streamed both ways. */
async function serve(handle: (request: Request) => Promise<Response>): Promise<Server> {
  const server = createServer((req, res) => {
    void (async () => {
      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableFinished) controller.abort();
      });
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      }
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const init: RequestInit & { duplex?: 'half' } = {
        method: req.method,
        headers,
        signal: controller.signal,
        ...(hasBody
          ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: 'half' }
          : {}),
      };
      const response = await handle(new Request(`http://127.0.0.1${req.url ?? '/'}`, init));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          res.write(chunk);
        }
      }
      res.end();
    })().catch((err: unknown) => {
      if (!res.headersSent) res.writeHead(500);
      res.end(String(err));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

function isPolicy(
  composition: Readonly<Record<string, string>> | readonly MissionPolicyEntry[],
): composition is readonly MissionPolicyEntry[] {
  return Array.isArray(composition);
}
