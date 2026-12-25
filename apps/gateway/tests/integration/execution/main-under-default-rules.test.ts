/**
 * Main stays out of reach under the GitHub plugin's default rules alone (risk model §2.3,
 * §7.4): an account connected through the real connect flow gets the rules the plugin
 * declares — main, release/* and protected branches in `protected`; feature-*, feat/* and
 * fix/* in `work` — with no rights. A mission picking those labels and the built-in root,
 * given only what the calls need off main, merges nothing into main and pushes nothing to it:
 * the merge is refused `action-not-granted` on `github.protected-branch-write`, the push on
 * `github.git-push` and `github.protected-branch-write`, both in main's label, and nothing reaches
 * GitHub. Given that right on `protected`, the same merge runs: the refusal is the rights', not
 * the reach's. A call reaching several labels raises one request for every action it lacks, in
 * the label its part landed in (spec §3.3 bis): a merge with no rights asks `github.read-code`
 * in `work` and `github.branch-write` in `protected`, a release `github.create-release` on the
 * root and `github.read-code` in `protected`; one yes grants them all.
 *
 * The real composition root, the real GitHub plugin, the git door on a local listener with the
 * real `git` client, and `FakeGithubHost` behind `serviceFetch`; the routes it does not serve
 * (the token's user, the branch list, a pull request and its merge) are answered here.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { GRANT_ADVICE, LABEL_USERS_GRANT } from '@vaubaan/gateway-core';
import { githubPlugin } from '@vaubaan/plugin-github';
import type { RiskId } from '@vaubaan/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_COOKIE } from '../../../src/server/auth';
import { JUST_CREATED_SENTENCE } from '../../../src/server/execution/reach-ask';
import type { SortingInput } from '../../../src/server/store/repositories/account-sorting';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { FakeGithubHost, isolatedGitEnv } from '../git/fake-github-host';
import { KIT_CREDENTIAL_HELPER } from '../git/support';

const PUBLIC_URL = 'https://gateway.example.com';
const PAT = 'github_pat_11AAAAAAA0DEFAULTS_0123456789abcdefghijklmnopqrstuvwxyz';
const REPOSITORY = 'acme/app';
const REPO = { owner: 'acme', repo: 'app' };
const API = 'https://api.github.com';

interface Upstream {
  readonly method: string;
  readonly url: string;
}

describe('a GitHub account connected under the default rules alone', () => {
  let rig: ExecutionInstance;
  let host: FakeGithubHost;
  let server: Server;
  let accountId: string;
  let home: string;
  const upstream: Upstream[] = [];
  const scratch: string[] = [];
  /** While set, the branch list waits for it: the discovery after a creating call has not run. */
  let branchListHeld: Promise<void> | null = null;

  /** GitHub as the connect flow, discovery and the merge read it; the rest is the host's. */
  const serviceFetch: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? 'GET';
    upstream.push({ method, url });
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
    if (url.includes(`/repos/${REPOSITORY}/contents/`)) {
      if (method === 'GET') return new Response('{"message":"Not Found"}', { status: 404 });
      return new Response(
        JSON.stringify({ content: { path: 'notes.md', sha: 'f1' }, commit: { sha: 'c1' } }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    }
    if (method === 'GET' && url.startsWith(`${API}/repos/${REPOSITORY}/branches`)) {
      if (branchListHeld) await branchListHeld;
      // None is protected: the filter discovery reads (`?protected=true`) returns none.
      if (new URL(url).searchParams.get('protected') === 'true') return json([]);
      const refs = await host.refs(REPOSITORY);
      return json(
        Object.keys(refs)
          .filter((ref) => ref.startsWith('refs/heads/'))
          .map((ref) => ({ name: ref.slice('refs/heads/'.length), protected: false })),
      );
    }
    if (method === 'GET' && url === `${API}/repos/${REPOSITORY}/pulls/1`) {
      return json({
        number: 1,
        base: { ref: 'main' },
        head: { ref: 'feat/x', repo: { full_name: REPOSITORY } },
        state: 'open',
      });
    }
    if (method === 'PUT' && url === `${API}/repos/${REPOSITORY}/pulls/1/merge`) {
      return json({ merged: true, sha: 'abc' });
    }
    return host.fetch(input, init);
  };

  beforeAll(async () => {
    host = await FakeGithubHost.start();
    await host.createRepository(REPOSITORY);
    await host.git(REPOSITORY, ['branch', 'feat/x', 'main']);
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
    server = await serve(rig.root.git.handle);
    home = mkdtempSync(join(tmpdir(), 'vaubaan-defaults-home-'));
    scratch.push(home);
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rig.close();
    await host.close();
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  /**
   * Adds these rights to the account's labels and keeps its labels and rules as the connection
   * wrote them; returns a function that puts the rights back.
   */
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

  /** The id of the account's label `name`; `*root` names the built-in root. */
  function labelId(name: string): string {
    const label = rig.root.store.accountSorting
      .sortingOf(accountId)
      .labels.find((l) => (name === '*root' ? l.builtin === 'root' : l.name === name));
    if (!label) throw new Error(`no label ${name}`);
    return label.id;
  }

  async function missionOnDefaults() {
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Build feat/x',
      accounts: [{ account_id: accountId, labels: ['protected', 'work', '*root'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  }

  function git(cwd: string, args: readonly string[], key: string | null) {
    return runGit(cwd, args, home, key);
  }

  it('connects with the default labels and rules, and no rights', () => {
    const sorting = rig.root.store.accountSorting.sortingOf(accountId);
    expect(sorting.labels.filter((l) => l.builtin === null).map((l) => [l.name, l.level])).toEqual([
      ['protected', 'branch'],
      ['work', 'branch'],
    ]);
    expect(sorting.rules.map((r) => r.conditions.map((c) => c.glob))).toEqual([
      ['main', 'release/*', 'protected'],
      ['feature-*', 'feat/*', 'fix/*'],
    ]);
    expect(sorting.rights).toEqual([]);
  });

  it('merges nothing into main under the default rules alone: action-not-granted names github.protected-branch-write on main and asks for it, nothing sent upstream', async () => {
    // Reading the head, a feature branch, is the one right given: what is left is main's.
    const restore = addRights({ work: ['github.read-code'] });
    try {
      const mission = await missionOnDefaults();
      const before = upstream.length;
      const body = await rig.call(mission, 'github__merge_pull_request', {
        ...REPO,
        pull_number: 1,
        head: 'feat/x',
        base: 'main',
      });
      expect(body.error?.data?.code).toBe('action-not-granted');
      expect(body.error?.data?.missing_risks).toEqual(['github.protected-branch-write']);
      // The part refused is the write on main, judged in main's default label.
      const hint = String(body.error?.data?.hint);
      expect(hint).toContain('(github.protected-branch-write in the label "protected")');
      expect(hint).toContain('github.protected-branch-write on acme/app:main ;');
      // The call reaches two labels and is refused in one of them: one request asks for the
      // missing action in that label (spec §3.3 bis), and the refusal carries its URL.
      expect(body.error?.data).toMatchObject({
        request_id: expect.any(String) as unknown,
        request_url: expect.stringContaining('/r/') as unknown,
        label: 'protected',
      });
      expect(hint).toContain(String(body.error?.data?.request_url));
      const request = await rig.root.store.requests.getById(String(body.error?.data?.request_id));
      expect(request).toMatchObject({
        sort: 'grant-action',
        riskId: 'github.protected-branch-write',
        lines: [{ holdingId: labelId('protected'), riskId: 'github.protected-branch-write' }],
      });
      expect(upstream.slice(before).filter((c) => c.method !== 'GET')).toEqual([]);
      expect(upstream.slice(before).some((c) => c.url.endsWith('/pulls/1/merge'))).toBe(false);
    } finally {
      restore();
    }
  });

  it('the same merge runs once protected holds github.protected-branch-write: the refusal above is the rights, not the reach', async () => {
    const restore = addRights({
      work: ['github.read-code'],
      protected: ['github.protected-branch-write'],
    });
    try {
      const mission = await missionOnDefaults();
      const body = await rig.call(mission, 'github__merge_pull_request', {
        ...REPO,
        pull_number: 1,
        head: 'feat/x',
        base: 'main',
      });
      expect(body.error).toBeUndefined();
      expect(upstream.some((c) => c.method === 'PUT' && c.url.endsWith('/pulls/1/merge'))).toBe(
        true,
      );
    } finally {
      restore();
    }
  });

  it('asks for every missing action of a merge refused in both its labels with one request; one yes on it lets the same merge run', async () => {
    const mission = await missionOnDefaults();
    const merge = {
      ...REPO,
      pull_number: 1,
      head: 'feat/x',
      base: 'main',
    };
    const refused = await rig.call(mission, 'github__merge_pull_request', merge);
    expect(refused.error?.data?.code).toBe('action-not-granted');
    const hint = String(refused.error?.data?.hint);
    expect(hint).toContain(`'github.read-code' in "work"`);
    expect(hint).toContain(`'github.protected-branch-write' in "protected"`);
    expect(hint).toContain('One request to grant each of those actions to its label was raised');
    const id = String(refused.error?.data?.request_id);
    const request = await rig.root.store.requests.getById(id);
    expect(request?.sort).toBe('grant-action');
    expect(new Set(request?.lines.map((l) => `${l.riskId}@${l.holdingId}`))).toEqual(
      new Set([
        `github.read-code@${labelId('work')}`,
        `github.protected-branch-write@${labelId('protected')}`,
      ]),
    );
    // The same refusal again reuses it: one request per call, never one per label.
    const again = await rig.call(mission, 'github__merge_pull_request', merge);
    expect(again.error?.data?.request_id).toBe(id);
    expect(await rig.root.store.requests.listForMission(mission.mission.id)).toHaveLength(1);

    // The page shows every label and action asked.
    const seen = await rig.root.requests.service.view(rig.ada, id);
    if (seen.outcome !== 'ok' || seen.view.sort !== 'grant-action') throw new Error('no view');
    expect(
      new Set(seen.view.lines.map((l) => `${l.action.risk_id}@${l.facts?.label.name ?? ''}`)),
    ).toEqual(new Set(['github.read-code@work', 'github.protected-branch-write@protected']));

    // One answer grants both lines, each with its own right; nothing runs till the call is sent again.
    const restore = addRights({});
    const before = upstream.length;
    const decided = await rig.root.requests.service.decide(rig.ada, id, {
      resolution: 'grant',
      quota: '5',
      period_seconds: '86400',
      gate: 'auto',
      quota_1: '2',
      period_seconds_1: '3600',
      gate_1: 'auto',
    });
    expect(decided).toMatchObject({ ok: true, request: { state: 'granted' } });
    expect(upstream.slice(before).filter((c) => c.method !== 'GET')).toEqual([]);
    const rights = rig.root.store.accountSorting
      .sortingOf(accountId)
      .rights.filter(
        (r) => r.riskId === 'github.read-code' || r.riskId === 'github.protected-branch-write',
      );
    expect(rights).toHaveLength(2);
    const [granted] = await rig.root.store.audit.list({ act: 'action-request-granted' });
    expect(granted).toMatchObject({
      user_id: rig.ada.id,
      object: { type: 'request', id },
      after: { lines: [expect.anything(), expect.anything()] },
    });
    try {
      const replay = await rig.call(mission, 'github__merge_pull_request', merge);
      expect(replay.error).toBeUndefined();
    } finally {
      // Back to no rights, for the tests after this one.
      restore();
    }
  });

  it('asks for a release refused on the root and on main with one request, as in 5.x', async () => {
    const mission = await missionOnDefaults();
    const before = upstream.length;
    const refused = await rig.call(mission, 'github__create_release', {
      ...REPO,
      tag_name: 'v1',
      target_commitish: 'main',
    });
    expect(refused.error?.data?.code).toBe('action-not-granted');
    expect(refused.error?.data?.request_url).toEqual(expect.stringContaining('/r/'));
    const request = await rig.root.store.requests.getById(String(refused.error?.data?.request_id));
    expect(new Set(request?.lines.map((l) => `${l.riskId}@${l.holdingId}`))).toEqual(
      new Set([
        `github.create-release@${labelId('*root')}`,
        `github.read-code@${labelId('protected')}`,
      ]),
    );
    expect(upstream.slice(before).filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('asks nothing for a branch just created, before its discovery: the write is refused with "retry in a few seconds", no request to grant protected; it runs once discovery has read it', async () => {
    const restore = addRights({
      '*root': ['github.branch-create'],
      protected: ['github.read-code'],
      work: ['github.branch-write'],
    });
    let release = (): void => undefined;
    branchListHeld = new Promise<void>((resolve) => (release = resolve));
    try {
      const mission = await missionOnDefaults();
      const created = await rig.call(mission, 'github__create_branch', {
        ...REPO,
        branch: 'feat/new',
        from_branch: 'main',
      });
      expect(created.error).toBeUndefined();
      const write = {
        ...REPO,
        branch: 'feat/new',
        path: 'notes.md',
        content: 'x',
        message: 'm',
      };
      // Recorded `protected` till GitHub says otherwise (created.ts), so in main's label.
      const before = upstream.length;
      const early = await rig.call(mission, 'github__create_or_update_file', write);
      expect(early.error?.data?.code).toBe('action-not-granted');
      expect(String(early.error?.data?.hint)).toContain(
        '(github.protected-branch-write in the label "protected")',
      );
      // Nothing asked: a yes would grant main's label a write for a working branch.
      expect(early.error?.data?.request_url ?? null).toBeNull();
      expect(String(early.error?.data?.hint)).toContain(JUST_CREATED_SENTENCE);
      expect(String(early.error?.data?.hint)).not.toContain(GRANT_ADVICE);
      expect(String(early.error?.data?.hint)).not.toContain(LABEL_USERS_GRANT);
      expect(upstream.slice(before).filter((c) => c.method !== 'GET')).toEqual([]);
      expect(await rig.root.store.requests.listForMission(mission.mission.id)).toEqual([]);
      release();
      await rig.root.accounts.discoveryAfterCall.idle();
      const late = await rig.call(mission, 'github__create_or_update_file', write);
      expect(late.error).toBeUndefined();
    } finally {
      release();
      branchListHeld = null;
      restore();
    }
  });

  it('pushes nothing to main under the default rules alone: refused on github.git-push and github.protected-branch-write in protected, nothing stored upstream', async () => {
    // A clone is an act on the repository (the built-in root). Pushing feature branches is
    // given (`work`): a mission no label of which holds a git push is refused the push service
    // as a whole, before any ref is judged; here main's ref is judged in its own label.
    const restore = addRights({ '*root': ['github.read-repository'], work: ['github.git-push'] });
    try {
      const mission = await missionOnDefaults();
      const dir = mkdtempSync(join(tmpdir(), 'vaubaan-defaults-agent-'));
      scratch.push(dir);
      const cloned = await git(dir, ['clone', '-q', remote(server), 'app'], mission.token);
      expect(cloned.code, cloned.stderr).toBe(0);
      const repo = join(dir, 'app');
      mkdirSync(join(repo, 'src'), { recursive: true });
      writeFileSync(join(repo, 'src', 'main.ts'), 'x\n');
      expect((await git(repo, ['add', '-A'], null)).code).toBe(0);
      expect((await git(repo, ['commit', '-q', '-m', 'change'], null)).code).toBe(0);
      const main = await host.refOf(REPOSITORY, 'refs/heads/main');
      const before = host.requests.length;
      const sent = upstream.length;
      const pushed = await git(repo, ['push', 'origin', 'main'], mission.token);
      expect(pushed.code).not.toBe(0);
      // A push to main is a git push and a write on main: both missing in main's default label.
      expect(pushed.stderr).toContain(
        "[remote rejected] main -> main (permissions github.git-push, github.protected-branch-write are not in this mission's label",
      );
      expect(pushed.stderr).toContain(
        'github.git-push, github.protected-branch-write in the label "protected"',
      );
      expect(pushed.stderr).toContain(
        'github.git-push on acme/app:main ; github.protected-branch-write on acme/app:main.',
      );
      expect(await host.refOf(REPOSITORY, 'refs/heads/main')).toBe(main);
      expect(
        host.requests
          .slice(before)
          .filter((r) => r.method === 'POST' && r.path.endsWith('/git-receive-pack')),
      ).toEqual([]);
      expect(upstream.slice(sent).filter((c) => c.method !== 'GET')).toEqual([]);
    } finally {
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

/** The git door on a local listener, the body streamed both ways. */
async function serve(handle: (request: Request) => Promise<Response>): Promise<Server> {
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
