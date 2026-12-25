/**
 * A git push that creates a branch under the GitHub plugin's default rules (P934, GitHub 9.0.0):
 * the branch GitHub does not hold counts as protected until discovery lists it, whatever its
 * name, so it lands in `protected` and its write is `github.protected-branch-write`, which
 * `github.branch-write` does not grant; the push schedules the discovery that reads GitHub's
 * fact, and the next push on a working branch is judged in `work`. A branch GitHub holds that
 * the account does not list yet is no creation: it
 * stays closed, its refusal asks nothing and says it is not discovered yet, and the discovery it
 * launches lets the next push be decided on GitHub's facts. "Created" is read on the refs GitHub
 * advertises when the push arrives, never on the client's `old`. The refusal line names the
 * branch. Discovery also reads `?protected=true` (rulesets): a branch it returns is protected,
 * whatever its own field says.
 *
 * The real composition root, the real GitHub plugin, the git door on a local listener with the
 * real `git` client, and `FakeGithubHost` behind `serviceFetch`; the token's user and the branch
 * list are answered here.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { githubPlugin } from '@vaubaan/plugin-github';
import type { RiskId } from '@vaubaan/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_COOKIE } from '../../../src/server/auth';
import type { AuditCallRecord } from '../../../src/server/store';
import { NOT_DISCOVERED_SENTENCE } from '../../../src/server/execution/reach-ask';
import type { SortingInput } from '../../../src/server/store/repositories/account-sorting';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { FakeGithubHost, isolatedGitEnv } from './fake-github-host';
import { KIT_CREDENTIAL_HELPER } from './support';

const PUBLIC_URL = 'https://gateway.example.com';
const PAT = 'github_pat_11AAAAAAA0DEFAULTS_0123456789abcdefghijklmnopqrstuvwxyz';
const REPOSITORY = 'acme/app';
const API = 'https://api.github.com';
/** The refusal line of a branch the mission does not reach (`words.ts`). */
const NOT_REACHED_LINE = 'this mission does not reach a branch this call names';

describe('a git push that creates a branch, under the default rules', () => {
  let rig: ExecutionInstance;
  let host: FakeGithubHost;
  let server: Server;
  let accountId: string;
  let home: string;
  const scratch: string[] = [];
  /** Branches a ruleset protects: their own field says false, `?protected=true` returns them. */
  const ruleset = new Set<string>(['guarded']);
  /** While set, `?protected=true` fails: discovery fails as a failing branch list does. */
  let filterFails = false;
  /** Runs once after the next push advertisement (`serve`). */
  let afterRefs: (() => Promise<void>) | null = null;

  const serviceFetch: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? 'GET';
    const json = (body: unknown, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json', ...headers },
      });
    if (method === 'GET' && url === `${API}/user`) {
      return json(
        { login: 'acme-bot' },
        { 'github-authentication-token-expiration': '2027-01-15 10:30:00 UTC' },
      );
    }
    if (method === 'GET' && url.startsWith(`${API}/repos/${REPOSITORY}/branches`)) {
      const refs = await host.refs(REPOSITORY);
      const names = Object.keys(refs)
        .filter((ref) => ref.startsWith('refs/heads/'))
        .map((ref) => ref.slice('refs/heads/'.length));
      if (new URL(url).searchParams.get('protected') === 'true') {
        if (filterFails) return new Response('{"message":"Server Error"}', { status: 500 });
        return json(names.filter((n) => ruleset.has(n)).map((name) => ({ name, protected: true })));
      }
      // The branch's own field never says it: only the filter does (a ruleset).
      return json(names.map((name) => ({ name, protected: false })));
    }
    return host.fetch(input, init);
  };

  beforeAll(async () => {
    host = await FakeGithubHost.start();
    await host.createRepository(REPOSITORY);
    await host.git(REPOSITORY, ['branch', 'feat/x', 'main']);
    await host.git(REPOSITORY, ['branch', 'guarded', 'main']);
    host.acceptToken(PAT, { metadata: 'read', contents: 'write', workflows: 'write' });
    rig = await executionInstance({ plugins: [githubPlugin], deps: { serviceFetch } });
    const issued = await rig.root.auth.sessions.create({
      kind: 'user',
      userId: rig.ada.id,
      login: { email: 'ada@example.com', groups: [] },
    });
    const connected = await rig.root.accounts.handlers.connect(
      new Request(`${PUBLIC_URL}/accounts/connect/github`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: PUBLIC_URL,
          cookie: `${SESSION_COOKIE}=${issued.id}`,
        },
        body: new URLSearchParams({
          name: 'acme/app',
          'field.token': PAT,
          'field.repository': REPOSITORY,
        }).toString(),
      }),
      'github',
    );
    expect(connected.status).toBe(303);
    const account = (await rig.root.store.accounts.list()).find((a) => a.service === 'github');
    if (!account) throw new Error('the connect flow stored no GitHub account');
    accountId = account.id;
    server = await serve(rig.root.git.handle, () => {
      const hook = afterRefs;
      afterRefs = null;
      return hook;
    });
    home = mkdtempSync(join(tmpdir(), 'vaubaan-creates-home-'));
    scratch.push(home);
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rig.close();
    await host.close();
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  /** These rights on the account's labels, its labels and rules as the connection wrote them. */
  function addRights(rights: Readonly<Record<string, readonly RiskId[]>>): () => void {
    const store = rig.root.store.accountSorting;
    const before = store.sortingOf(accountId);
    const nameOf = new Map(before.labels.map((l) => [l.id, l.name]));
    const levelOfRule = (labelOf: string | null) =>
      before.unsorted.find((u) => u.id === labelOf)?.level;
    const write = (extra: Readonly<Record<string, readonly RiskId[]>>) => {
      const input: SortingInput = {
        labels: before.labels
          .filter((l) => l.builtin === null)
          .map((l) => ({ id: l.id, name: l.name, level: l.level })),
        rules: before.rules.map((r) => {
          const label = r.labelId === null ? null : (nameOf.get(r.labelId) ?? null);
          const level = r.level ?? levelOfRule(r.labelId);
          return {
            label,
            ...(level !== undefined ? { level } : {}),
            operator: r.operator,
            conditions: r.conditions,
          };
        }),
        rights: [
          ...before.rights.map((g) => ({ ...g, label: nameOf.get(g.labelId) ?? '' })),
          ...Object.entries(extra).flatMap(([label, riskIds]) =>
            riskIds.map((riskId) => ({
              label,
              riskId,
              gate: 'auto' as const,
              quota: 10,
              periodSeconds: 86_400,
            })),
          ),
        ],
      };
      store.replaceSorting(accountId, input);
    };
    write(rights);
    return () => write({});
  }

  /**
   * What a feature-branch mission is given: clone and create at root, push and write in work;
   * the code its commits come from is read wherever it is (`provenance`), main's included.
   */
  const FEATURE_RIGHTS = {
    '*root': ['github.read-repository', 'github.branch-create'],
    work: ['github.git-push', 'github.branch-write', 'github.read-code'],
    protected: ['github.read-code'],
  } as const satisfies Readonly<Record<string, readonly RiskId[]>>;

  /** The same, and a push and a protected write in protected: what creates a branch by git. */
  const CREATING_RIGHTS = {
    ...FEATURE_RIGHTS,
    protected: ['github.read-code', 'github.git-push', 'github.protected-branch-write'],
  } as const satisfies Readonly<Record<string, readonly RiskId[]>>;

  async function missionOnDefaults() {
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Build features',
      accounts: [{ account_id: accountId, labels: ['protected', 'work', '*root'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return { id: issued.mission.id, token: issued.token.secret };
  }

  function git(cwd: string, args: readonly string[], key: string | null) {
    return runGit(cwd, args, home, key);
  }

  /** A clone of the repository with one commit on `branch`, made from `from` (local or remote). */
  async function workOn(token: string, branch: string, from: string | null): Promise<string> {
    const dir = mkdtempSync(join(tmpdir(), 'vaubaan-creates-agent-'));
    scratch.push(dir);
    const cloned = await git(dir, ['clone', '-q', remote(server), 'app'], token);
    expect(cloned.code, cloned.stderr).toBe(0);
    const repo = join(dir, 'app');
    const checkout =
      from === null ? ['checkout', '-q', '-b', branch] : ['checkout', '-q', '-b', branch, from];
    expect((await git(repo, checkout, null)).code).toBe(0);
    writeFileSync(join(repo, `${branch.replace(/\//g, '-')}.txt`), `${branch}\n`);
    expect((await git(repo, ['add', '-A'], null)).code).toBe(0);
    expect((await git(repo, ['commit', '-q', '-m', branch], null)).code).toBe(0);
    return repo;
  }

  function labelId(name: string): string {
    const label = rig.root.store.accountSorting
      .sortingOf(accountId)
      .labels.find((l) => l.name === name);
    if (!label) throw new Error(`no label ${name}`);
    return label.id;
  }

  async function listed(branch: string) {
    const rows = await rig.root.store.accounts.listResources(accountId);
    return rows.find((r) => r.ref === `${REPOSITORY}:${branch}`);
  }

  /** The last call entry of the mission's record. */
  async function lastCall(missionId: string): Promise<AuditCallRecord | undefined> {
    const calls = (await rig.root.store.audit.list({ missionId })).filter(
      (e): e is AuditCallRecord => e.kind === 'call',
    );
    return calls.at(-1);
  }

  async function receivePacks(from: number): Promise<number> {
    return host.requests
      .slice(from)
      .filter((r) => r.method === 'POST' && r.path.endsWith('/git-receive-pack')).length;
  }

  it('connects a branch a ruleset protects as protected, though its own field says false: it sorts into protected', async () => {
    expect((await listed('guarded'))?.fields).toEqual({ protection: 'protected' });
    expect((await listed('feat/x'))?.fields).toEqual({ protection: 'unprotected' });
    // Its label is protected: a write on it is judged there, never in work nor Unsorted.
    const restore = addRights(FEATURE_RIGHTS);
    try {
      const mission = await missionOnDefaults();
      const repo = await workOn(mission.token, 'guarded', 'origin/guarded');
      const pushed = await git(repo, ['push', 'origin', 'guarded'], mission.token);
      expect(pushed.code).not.toBe(0);
      expect(pushed.stderr).toContain(
        "[remote rejected] guarded -> guarded (permissions github.git-push, github.protected-branch-write are not in this mission's label",
      );
      expect(pushed.stderr).toContain(
        'github.git-push, github.protected-branch-write in the label "protected"',
      );
    } finally {
      restore();
    }
  });

  it('(t1) a push creating feat/new-w counts it protected: refused in protected for want of a protected write, never judged in work', async () => {
    const restore = addRights(FEATURE_RIGHTS);
    try {
      const mission = await missionOnDefaults();
      const repo = await workOn(mission.token, 'feat/new-w', null);
      const sent = host.requests.length;
      const pushed = await git(repo, ['push', 'origin', 'feat/new-w'], mission.token);
      expect(pushed.code).not.toBe(0);
      expect(pushed.stderr).toContain(
        'github.git-push, github.protected-branch-write in the label "protected"',
      );
      expect(pushed.stderr).not.toContain('in the label "work"');
      expect(await lastCall(mission.id)).toMatchObject({
        decision: 'refused',
        refusal_code: 'action-not-granted',
      });
      expect(await host.refOf(REPOSITORY, 'refs/heads/feat/new-w')).toBeNull();
      expect(await receivePacks(sent)).toBe(0);
    } finally {
      restore();
    }
  });

  it('(t1) pushes a new feat/new-x judged in protected, schedules the discovery that lists it, and the next push is judged in work', async () => {
    const restore = addRights(CREATING_RIGHTS);
    try {
      const mission = await missionOnDefaults();
      const repo = await workOn(mission.token, 'feat/new-x', null);
      expect(await listed('feat/new-x')).toBeUndefined();
      const pushed = await git(repo, ['push', 'origin', 'feat/new-x'], mission.token);
      expect(pushed.code, pushed.stderr).toBe(0);
      expect(await host.refOf(REPOSITORY, 'refs/heads/feat/new-x')).not.toBeNull();
      const entry = await lastCall(mission.id);
      expect(entry).toMatchObject({ decision: 'allowed' });
      expect(entry?.holding_ids).toContain(labelId('protected'));
      // Counted protected: the write on it is the protected write, never branch-write.
      const write = (e: AuditCallRecord | undefined) =>
        (e?.parts ?? [])
          .filter((p) => p.resource === `${REPOSITORY}:feat/new-x`)
          .map((p) => p.action);
      expect(write(entry)).toContain('github.protected-branch-write');
      expect(write(entry)).not.toContain('github.branch-write');
      // The push itself scheduled the discovery: GitHub's fact replaces the assumed one.
      await rig.root.accounts.discoveryAfterCall.idle();
      expect((await listed('feat/new-x'))?.fields).toEqual({ protection: 'unprotected' });
      writeFileSync(join(repo, 'more.txt'), 'more\n');
      expect((await git(repo, ['add', '-A'], null)).code).toBe(0);
      expect((await git(repo, ['commit', '-q', '-m', 'more'], null)).code).toBe(0);
      const again = await git(repo, ['push', 'origin', 'feat/new-x'], mission.token);
      expect(again.code, again.stderr).toBe(0);
      const next = await lastCall(mission.id);
      expect(next?.holding_ids).toContain(labelId('work'));
      expect(next?.holding_ids).not.toContain(labelId('protected'));
      expect(write(next)).toContain('github.branch-write');
      expect(write(next)).not.toContain('github.protected-branch-write');
    } finally {
      restore();
    }
  });

  it('(t2) a push creating release/9 falls in protected: refused action-not-granted there, never judged in work', async () => {
    const restore = addRights(FEATURE_RIGHTS);
    try {
      const mission = await missionOnDefaults();
      const repo = await workOn(mission.token, 'release/9', null);
      const sent = host.requests.length;
      const pushed = await git(repo, ['push', 'origin', 'release/9'], mission.token);
      expect(pushed.code).not.toBe(0);
      expect(pushed.stderr).toContain(
        "[remote rejected] release/9 -> release/9 (permissions github.git-push, github.protected-branch-write are not in this mission's label",
      );
      expect(pushed.stderr).toContain(
        'github.git-push, github.protected-branch-write in the label "protected"',
      );
      expect(pushed.stderr).not.toContain('in the label "work"');
      expect(await lastCall(mission.id)).toMatchObject({
        decision: 'refused',
        refusal_code: 'action-not-granted',
      });
      expect(await host.refOf(REPOSITORY, 'refs/heads/release/9')).toBeNull();
      expect(await receivePacks(sent)).toBe(0);
    } finally {
      restore();
    }
  });

  it('(t3, t4) a push on a branch GitHub holds and the account does not list is refused closed, asks nothing, says "not discovered yet" on a branch line, and launches the discovery: the retry passes in work', async () => {
    await host.git(REPOSITORY, ['branch', 'feat/y', 'main']);
    const restore = addRights(FEATURE_RIGHTS);
    try {
      const mission = await missionOnDefaults();
      const repo = await workOn(mission.token, 'feat/y', 'origin/feat/y');
      expect(await listed('feat/y')).toBeUndefined();
      const before = await host.refOf(REPOSITORY, 'refs/heads/feat/y');
      const sent = host.requests.length;
      const refused = await git(repo, ['push', 'origin', 'feat/y'], mission.token);
      expect(refused.code).not.toBe(0);
      expect(refused.stderr).toContain(`[remote rejected] feat/y -> feat/y (${NOT_REACHED_LINE})`);
      expect(refused.stderr).toContain(NOT_DISCOVERED_SENTENCE);
      expect(refused.stderr).not.toContain('/requests/');
      expect(await rig.root.store.requests.listForMission(mission.id)).toEqual([]);
      expect(await lastCall(mission.id)).toMatchObject({ refusal_code: 'label-not-in-mission' });
      expect(await host.refOf(REPOSITORY, 'refs/heads/feat/y')).toBe(before);
      expect(await receivePacks(sent)).toBe(0);
      // The refusal launched the discovery: the retry is decided on GitHub's facts.
      await rig.root.accounts.discoveryAfterCall.idle();
      expect((await listed('feat/y'))?.fields).toEqual({ protection: 'unprotected' });
      const retried = await git(repo, ['push', 'origin', 'feat/y'], mission.token);
      expect(retried.code, retried.stderr).toBe(0);
      const entry = await lastCall(mission.id);
      expect(entry).toMatchObject({ decision: 'allowed' });
      expect(entry?.holding_ids).toContain(labelId('work'));
    } finally {
      restore();
    }
  });

  it("(t3) the same on a branch a ruleset protects: once discovered, the retry is judged on protected's rights", async () => {
    await host.git(REPOSITORY, ['branch', 'feat/p', 'main']);
    ruleset.add('feat/p');
    const restore = addRights(FEATURE_RIGHTS);
    try {
      const mission = await missionOnDefaults();
      const repo = await workOn(mission.token, 'feat/p', 'origin/feat/p');
      const refused = await git(repo, ['push', 'origin', 'feat/p'], mission.token);
      expect(refused.code).not.toBe(0);
      expect(refused.stderr).toContain(`[remote rejected] feat/p -> feat/p (${NOT_REACHED_LINE})`);
      expect(refused.stderr).toContain(NOT_DISCOVERED_SENTENCE);
      expect(await rig.root.store.requests.listForMission(mission.id)).toEqual([]);
      await rig.root.accounts.discoveryAfterCall.idle();
      expect((await listed('feat/p'))?.fields).toEqual({ protection: 'protected' });
      const retried = await git(repo, ['push', 'origin', 'feat/p'], mission.token);
      expect(retried.code).not.toBe(0);
      expect(retried.stderr).toContain(
        'github.git-push, github.protected-branch-write in the label "protected"',
      );
    } finally {
      restore();
    }
  });

  it("a push whose client believes a branch new while GitHub holds it is judged on GitHub's refs: no creation, refused closed as not discovered, nothing stored", async () => {
    const restore = addRights(FEATURE_RIGHTS);
    try {
      const mission = await missionOnDefaults();
      const repo = await workOn(mission.token, 'feat/z', null);
      // GitHub gets feat/z once the client has read the refs: it sends an all-zeros old.
      afterRefs = async () => {
        await host.git(REPOSITORY, ['branch', 'feat/z', 'main']);
      };
      const sent = host.requests.length;
      const pushed = await git(repo, ['push', 'origin', 'feat/z'], mission.token);
      expect(pushed.code).not.toBe(0);
      expect(pushed.stderr).toContain(`[remote rejected] feat/z -> feat/z (${NOT_REACHED_LINE})`);
      expect(pushed.stderr).toContain(NOT_DISCOVERED_SENTENCE);
      expect(await rig.root.store.requests.listForMission(mission.id)).toEqual([]);
      expect(await receivePacks(sent)).toBe(0);
      await rig.root.accounts.discoveryAfterCall.idle();
    } finally {
      afterRefs = null;
      restore();
    }
  });

  it('a push creating docs/x, which no name rule names, lands in protected by its assumed protection: refused there for want of a push and a protected write', async () => {
    const restore = addRights(FEATURE_RIGHTS);
    try {
      const mission = await missionOnDefaults();
      const repo = await workOn(mission.token, 'docs/x', null);
      const pushed = await git(repo, ['push', 'origin', 'docs/x'], mission.token);
      expect(pushed.code).not.toBe(0);
      expect(pushed.stderr).toContain(
        'github.git-push, github.protected-branch-write in the label "protected"',
      );
      expect(pushed.stderr).not.toContain(NOT_DISCOVERED_SENTENCE);
      // Two permissions missing in protected: one request asks for both (spec §3.3 bis).
      const requests = await rig.root.store.requests.listForMission(mission.id);
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ sort: 'grant-action', tool: 'github__git_push' });
      expect(new Set(requests[0]?.lines.map((l) => l.riskId))).toEqual(
        new Set(['github.git-push', 'github.protected-branch-write']),
      );
      expect(await host.refOf(REPOSITORY, 'refs/heads/docs/x')).toBeNull();
    } finally {
      restore();
    }
  });

  it('a protected filter that fails fails the discovery: a branch listed protected stays so, one with no fact stays unlisted and closed', async () => {
    await host.git(REPOSITORY, ['branch', 'feat/q', 'main']);
    filterFails = true;
    const restore = addRights(FEATURE_RIGHTS);
    try {
      const ada = { user: rig.ada, groups: await rig.root.store.groups.groupsOf(rig.ada.id) };
      expect(await rig.root.accounts.service.discover(ada, accountId)).toMatchObject({ ok: false });
      expect((await listed('guarded'))?.fields).toEqual({ protection: 'protected' });
      expect(await listed('feat/q')).toBeUndefined();
      // No fact: never placed in work, refused as not discovered yet.
      const mission = await missionOnDefaults();
      const repo = await workOn(mission.token, 'feat/q', 'origin/feat/q');
      const pushed = await git(repo, ['push', 'origin', 'feat/q'], mission.token);
      expect(pushed.code).not.toBe(0);
      expect(pushed.stderr).toContain(NOT_DISCOVERED_SENTENCE);
      expect(await lastCall(mission.id)).toMatchObject({ refusal_code: 'label-not-in-mission' });
    } finally {
      filterFails = false;
      restore();
    }
  });
});

function remote(server: Server): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/git/github/${REPOSITORY}.git`;
}

/** The agent's git: an empty configuration, the setup kit's helper, the key in the environment. */
function runGit(
  cwd: string,
  args: readonly string[],
  home: string,
  key: string | null,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const config: Record<string, string> = {
    'credential.helper': KIT_CREDENTIAL_HELPER,
    'user.name': 'Agent',
    'user.email': 'agent@example.com',
    'init.defaultBranch': 'main',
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
    execFile('git', [...args], { cwd, env, timeout: 120_000 }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/**
 * The git door on a local listener, the body streamed both ways. `afterRefs`, when it returns a
 * function, runs once the door has answered a push's ref advertisement and before git reads it:
 * what GitHub holds then changes behind the client's back.
 */
async function serve(
  handle: (request: Request) => Promise<Response>,
  afterRefs: () => (() => Promise<void>) | null,
): Promise<Server> {
  const server = createServer((req, res) => {
    void (async () => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      }
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const init: RequestInit & { duplex?: 'half' } = {
        method: req.method,
        headers,
        ...(hasBody
          ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: 'half' }
          : {}),
      };
      const response = await handle(new Request(`http://127.0.0.1${req.url ?? '/'}`, init));
      // The advertisement git reads: not the 401 that asks it for the key first.
      const advertised =
        response.status === 200 && (req.url ?? '').includes('info/refs?service=git-receive-pack');
      const hook = advertised ? afterRefs() : null;
      if (hook !== null) await hook();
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
