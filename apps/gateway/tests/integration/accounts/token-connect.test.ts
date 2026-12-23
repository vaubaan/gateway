/**
 * A GitHub account connected with a fine-grained personal access token, end
 * to end inside the process (ADR one-place-to-authorize-services-token-first):
 * the real composition root on the `:memory:` store with the REAL encryptor,
 * the REAL GitHub plugin, and GitHub mocked by `mockFetch` (any other request
 * fails the test).
 *
 *   the token is the one way → pasted, checked at GitHub, stored sealed (the
 *   database is scanned for it) → a mission calls a tool with it → GitHub
 *   rejects the token → the account needs reconnecting → removing it asks
 *   GitHub nothing.
 */
import { createRegistry } from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import githubPlugin from '@vaubaan/plugin-github';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SESSION_COOKIE } from '../../../src/server/auth';
import { memoryStoreDeps } from '../../support/compose/testing';
import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { validEnv } from '../../support/config/testing';
import { NOTICE_PARAM } from '../../../src/server/accounts';
import { heldBy } from '../../support/store/labels';

const PUBLIC_URL = 'https://gateway.example.com';
const PAT = 'github_pat_11AAAAAAA0PLAINTEXT_0123456789abcdefghijklmnopqrstuvwxyz';
const EXPIRES = '2027-01-15 10:30:00 UTC';

describe('a GitHub account connected with a token', () => {
  let root: GatewayRoot;
  let github: MockFetch;
  let rejectToken: boolean;

  beforeEach(async () => {
    rejectToken = false;
    github = mockFetch([
      {
        method: 'GET',
        url: 'https://api.github.com/user',
        headers: { 'github-authentication-token-expiration': EXPIRES },
        body: { login: 'acme-bot' },
      },
      {
        method: 'GET',
        url: 'https://api.github.com/repos/acme/app',
        body: { full_name: 'acme/app', default_branch: 'main', private: true },
      },
      {
        method: 'GET',
        // The tool's listing, and discovery's pages (`?per_page=100&page=N`).
        url: (url) => url.startsWith('https://api.github.com/repos/acme/app/branches'),
        // None is protected: the filter discovery reads (`?protected=true`) returns none.
        respond: (call) =>
          rejectToken
            ? { message: 'Bad credentials' }
            : call.url.includes('protected=true')
              ? []
              : [{ name: 'main' }],
      },
    ]);
    root = await buildRoot({
      loadConfig: () => loadInstanceConfig({ env: validEnv({ VAUBAAN_PUBLIC_URL: PUBLIC_URL }) }),
      logWrite: () => undefined,
      buildRegistry: async () => createRegistry([githubPlugin]),
      serviceFetch: async (input, init) => {
        const response = await github(input, init);
        // The branch route answers 401 once the token is "revoked at GitHub".
        if (rejectToken && String(input).includes('/branches')) {
          return new Response(await response.text(), { status: 401 });
        }
        return response;
      },
      ...memoryStoreDeps,
    });
  });
  afterEach(async () => {
    await root.close();
  });

  async function signIn(email: string) {
    const user = await root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: email,
      email,
    });
    const issued = await root.auth.sessions.create({
      kind: 'user',
      userId: user.id,
      login: { email, groups: [] },
    });
    return { user, cookie: `${SESSION_COOKIE}=${issued.id}`, sessionId: issued.id };
  }

  function post(path: string, cookie: string, fields: Record<string, string>): Request {
    return new Request(`${PUBLIC_URL}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: PUBLIC_URL,
        cookie,
      },
      body: new URLSearchParams(fields).toString(),
    });
  }

  function databaseDump(): string {
    const { db } = root.store;
    const tables = db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .all();
    const parts: string[] = [];
    for (const { name } of tables) {
      for (const row of db.prepare<[], Record<string, unknown>>(`SELECT * FROM "${name}"`).all()) {
        for (const value of Object.values(row)) {
          parts.push(Buffer.isBuffer(value) ? value.toString('latin1') : String(value));
        }
      }
    }
    return parts.join('\n');
  }

  async function rpc(token: string, method: string, params: Record<string, unknown>) {
    const response = await root.execution.handlers.mcp(
      new Request(`${PUBLIC_URL}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    );
    return (await response.json()) as {
      result?: { content?: Array<{ text: string }>; tools?: Array<{ name: string }> };
      error?: { message: string; data?: Record<string, unknown> };
    };
  }

  it('connects, runs a tool with the token, then needs reconnecting', async () => {
    const alice = await signIn('alice@example.com');

    // The token is the one way: nothing to declare first.
    const offered = await root.accounts.service.service('github');
    expect(offered).toMatchObject({ kind: 'api-key', redirects: false });

    // A classic token is refused by the field's shape, before GitHub is asked.
    const classic = await root.accounts.handlers.connect(
      post('/accounts/connect/github', alice.cookie, {
        'field.token': 'ghp_0123456789abcdefghijklmnopqrstuvwxyzAB',
      }),
      'github',
    );
    expect(classic.status).toBe(303);
    expect(new URL(classic.headers.get('location') ?? '', PUBLIC_URL).pathname).toBe(
      '/accounts/new/github',
    );
    expect(github.calls).toHaveLength(0);

    // The account's one repository is asked for, before GitHub is asked too.
    const noRepository = await root.accounts.handlers.connect(
      post('/accounts/connect/github', alice.cookie, { 'field.token': PAT }),
      'github',
    );
    expect(new URL(noRepository.headers.get('location') ?? '', PUBLIC_URL).pathname).toBe(
      '/accounts/new/github',
    );
    expect(github.calls).toHaveLength(0);

    const connected = await root.accounts.handlers.connect(
      post('/accounts/connect/github', alice.cookie, {
        name: 'GitHub bot',
        'field.token': PAT,
        'field.repository': 'acme/app',
      }),
      'github',
    );
    expect(connected.status).toBe(303);
    const landing = new URL(connected.headers.get('location') ?? '', PUBLIC_URL);
    const notice = await root.accounts.notices.take(
      alice.sessionId,
      landing.searchParams.get(NOTICE_PARAM),
    );
    expect(notice?.tone).toBe('success');
    const [account] = await root.store.accounts.list();
    expect(account).toMatchObject({
      service: 'github',
      displayName: 'GitHub bot',
      status: 'active',
      credentialExpiresAt: '2027-01-15T10:30:00.000Z',
    });
    expect(account?.metadata).toMatchObject({ credential_kind: 'api-key', account: 'acme-bot' });
    // Alice has created no mission yet: her first account takes the connect flow's two
    // steps like any other, the labels first (spec §7.2); no mission is filled in for it.
    expect(landing.pathname).toBe(`/accounts/${account!.id}`);
    expect(landing.searchParams.get('connect')).toBe('labels');
    // One account, one repository: its branches are its items, whatever else the token reads.
    expect(
      (await root.store.accounts.listResources(account!.id)).map((r) => [
        r.ref,
        r.hidden,
        r.hiddenEdited,
      ]),
    ).toEqual([
      ['acme/app', false, false],
      ['acme/app:main', false, false],
    ]);
    // The plugin's default rules, written at connection with no rights (risk model §2.3).
    const sorting = root.store.accountSorting.sortingOf(account!.id);
    expect(sorting.labels.filter((l) => l.builtin === null).map((l) => [l.name, l.level])).toEqual([
      ['protected', 'branch'],
      ['work', 'branch'],
    ]);
    expect(sorting.rules.map((r) => r.conditions.map((c) => c.glob))).toEqual([
      ['main', 'release/*', 'protected'],
      ['feature-*', 'feat/*', 'fix/*'],
    ]);
    expect(sorting.rights).toEqual([]);
    // SDK 6 has the user's labels only: connecting and discovering wrote no account label.
    expect(root.store.labels.labelsOf(account!.id)).toEqual([]);
    expect(databaseDump()).not.toContain(PAT);
    for (const call of github.calls) expect(call.headers.authorization).toBe(`Bearer ${PAT}`);

    // A mission on it calls a tool with the token.
    const issued = await root.missions.service.issue(alice.user, {
      name: 'Read code',
      accounts: [
        heldBy(root.store, account!.id, 'all', {
          'github.read-code': { quota: 10 },
          // The branch list names no branch: root's "Read the repository" decides it.
          'github.read-repository': { quota: 10 },
        }),
      ],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const key = issued.token.secret;

    // The page that shows the key waits for its first call: none yet.
    const firstCall = async (): Promise<unknown> => {
      const answer = await root.missions.handlers.firstCall(
        post(`/api/missions/${issued.mission.id}/first-call`, alice.cookie, {}),
        issued.mission.id,
      );
      return (await answer.json()) as unknown;
    };
    expect(await firstCall()).toEqual({ called_at: null, first: null });

    // From here to the calls, nothing reads an account label for this SDK 6 account: neither
    // the mission's context at each call nor its catalog.
    const labelsRead = vi.spyOn(root.store.labels, 'labelsOf');
    // The handshake hands the agent its instructions, with nothing pasted (spec §4.4):
    // the short form, under the limit a client may cut at; the catalog carries the whole.
    const hello = (await rpc(key, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' },
    })) as { result?: { instructions?: string } };
    const short = hello.result?.instructions ?? '';
    expect(short).toContain('You are working on the Vaubaan mission "Read code"');
    expect(short).toContain('`acme/app:main`');
    expect(short).toContain('`approval-required`');
    expect(short.length).toBeLessThan(3_500);
    const catalog = (await (
      await root.execution.handlers.catalog(
        new Request(`${PUBLIC_URL}/mcp/catalog`, { headers: { authorization: `Bearer ${key}` } }),
      )
    ).json()) as {
      instructions?: string;
      tools: { name: string; callable: boolean }[];
      callable_tools: string[];
    };
    expect(catalog.instructions).toContain('### When a call is refused');
    // A tool no picked label grants an action of is marked: a call of it can never pass.
    // tools/list still lists it, so a refused call can ask (below).
    const callableOf = (name: string) => catalog.tools.find((t) => t.name === name)?.callable;
    expect(callableOf('github__list_branches')).toBe(true);
    expect(callableOf('github__add_issue_comment')).toBe(false);
    expect(catalog.callable_tools).not.toContain('github__add_issue_comment');
    expect(catalog.instructions?.length).toBeGreaterThan(short.length);

    const listed = await rpc(key, 'tools/list', {});
    const names = (listed.result?.tools ?? []).map((t) => t.name);
    expect(names).toContain('github__list_branches');
    expect(names).toContain('github__add_issue_comment');
    // The key was used, no tool called yet: connected, no first call to speak of.
    expect(await firstCall()).toMatchObject({ first: null });
    expect(JSON.stringify(await firstCall())).toMatch(/^\{"called_at":"\d{4}-/);

    // The first call is one the mission does not allow: said as refused, with its code.
    const refusedFirst = await rpc(key, 'tools/call', {
      name: 'github__add_issue_comment',
      arguments: { owner: 'acme', repo: 'app', issue_number: 1, body: 'Hello' },
    });
    expect(JSON.stringify(refusedFirst)).toContain('action-not-granted');
    expect(await firstCall()).toMatchObject({
      first: {
        outcome: 'refused',
        tool: 'github__add_issue_comment',
        refusal_code: 'action-not-granted',
      },
    });

    const branches = await rpc(key, 'tools/call', {
      name: 'github__list_branches',
      arguments: { owner: 'acme', repo: 'app' },
    });
    expect(branches.error).toBeUndefined();
    expect(JSON.parse(branches.result?.content?.[0]?.text ?? 'null')).toEqual([{ name: 'main' }]);
    expect(labelsRead).not.toHaveBeenCalled();
    labelsRead.mockRestore();

    // GitHub stops accepting the token (expired or deleted there): the account needs reconnecting.
    rejectToken = true;
    const rejected = await rpc(key, 'tools/call', {
      name: 'github__list_branches',
      arguments: { owner: 'acme', repo: 'app' },
    });
    expect(JSON.stringify(rejected)).toContain('account-unavailable');
    expect((await root.store.accounts.getById(account!.id))?.status).toBe('expired');

    // Reconnecting it, now that she has a mission, lands on the account's page.
    rejectToken = false;
    const again = await root.accounts.handlers.connect(
      post('/accounts/connect/github', alice.cookie, {
        account_id: account!.id,
        'field.token': PAT,
        'field.repository': 'acme/app',
      }),
      'github',
    );
    expect(new URL(again.headers.get('location') ?? '', PUBLIC_URL).pathname).toBe(
      `/accounts/${account!.id}`,
    );

    // A new connection, now that she has a mission, opens the connect flow's two steps:
    // the labels first (then the rules), before the account's page.
    const second = await root.accounts.handlers.connect(
      post('/accounts/connect/github', alice.cookie, {
        name: 'GitHub second',
        'field.token': PAT,
        'field.repository': 'acme/app',
      }),
      'github',
    );
    const labelsStep = new URL(second.headers.get('location') ?? '', PUBLIC_URL);
    const created = (await root.store.accounts.list()).find(
      (a) => a.displayName === 'GitHub second',
    );
    expect(labelsStep.pathname).toBe(`/accounts/${created!.id}`);
    expect(labelsStep.searchParams.get('connect')).toBe('labels');

    // Removing it asks GitHub nothing and says where to delete the token.
    const calls = github.calls.length;
    const revoked = await root.accounts.service.revoke({ user: alice.user }, account!.id);
    expect(revoked.serviceGrant).toBe('manual');
    expect(github.calls).toHaveLength(calls);
    expect(root.accounts.service.serviceGrantOf(revoked).grant.byHand).toMatch(
      /Fine-grained tokens/,
    );
  });

  it('reconnects with the token left blank: the stored token is kept; a token typed again replaces it', async () => {
    const alice = await signIn('alice@example.com');
    await root.accounts.handlers.connect(
      post('/accounts/connect/github', alice.cookie, {
        'field.token': PAT,
        'field.repository': 'acme/app',
      }),
      'github',
    );
    const [account] = await root.store.accounts.list();
    const storedToken = async (): Promise<unknown> => {
      const sealed = await root.store.accounts.getCredential(account!.id);
      return (JSON.parse(sealed ?? '{}') as { fields?: Record<string, string> }).fields?.token;
    };

    // The page fills the repository and says a token is stored; the person leaves it blank.
    const detail = await root.accounts.service.get({ user: alice.user }, account!.id);
    expect(detail.fields).toEqual({ repository: 'acme/app' });
    const calls = github.calls.length;
    const kept = await root.accounts.handlers.connect(
      post('/accounts/connect/github', alice.cookie, {
        account_id: account!.id,
        'field.token': '',
        'field.repository': 'acme/app',
      }),
      'github',
    );
    expect(new URL(kept.headers.get('location') ?? '', PUBLIC_URL).pathname).not.toBe(
      '/accounts/new/github',
    );
    // GitHub was asked again, with the stored token.
    const checks = github.calls.slice(calls);
    expect(checks.length).toBeGreaterThan(0);
    expect(checks[0]?.headers.authorization).toBe(`Bearer ${PAT}`);
    expect(await storedToken()).toBe(PAT);
    expect((await root.store.accounts.list()).length).toBe(1);

    const NEW_PAT = 'github_pat_11BBBBBBB0PLAINTEXT_0123456789abcdefghijklmnopqrstuvwxyz';
    await root.accounts.handlers.connect(
      post('/accounts/connect/github', alice.cookie, {
        account_id: account!.id,
        'field.token': NEW_PAT,
        'field.repository': 'acme/app',
      }),
      'github',
    );
    expect(await storedToken()).toBe(NEW_PAT);
  });
});
