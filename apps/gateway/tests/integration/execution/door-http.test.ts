/**
 * The execution door over HTTP, with the real GitHub plugin and a mocked
 * upstream (spec §10 "integration on an ephemeral instance"; never a real
 * service): an MCP client — the official SDK client, as a coding agent's
 * runtime would use it — connects with the mission token, lists the tools and
 * calls one; the gateway sends the account's token to the GitHub API and
 * returns the service's answer.
 *
 * Also here: the protocol edges of the door (2025-era and 2026-07-28 clients,
 * plain `curl`-style JSON-RPC), the bearer dispatch and the separation of the
 * three credentials (spec §6), token verification (the sha256 digest), the
 * surface rate limit, the catalog endpoint and "no secret in logs".
 */

import { Client, ProtocolError, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { jsonBytes } from '@vaubaan/gateway-core';
import { digestApiKey } from '@vaubaan/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { createGithubAccount } from '../../support/accounts/github';
import { SURFACE_RATE_LIMITED_RPC_CODE, type MissionCatalog } from '../../../src/server/execution';
import {
  executionInstance,
  line,
  TEST_PUBLIC_URL,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import type { AccountRecord } from '../../../src/server/store/types';
import type { MacroActionTrustLevels } from '../../../src/lib/missions/macro-actions';
import { heldBy, rightsAtTrustLevels, sortAccount } from '../../support/store/labels';

const INSTALLATION_ID = '4242';
const MINT_URL = `https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`;
const ACCOUNT_TOKEN = 'ghs_installation_token_never_returned';
const MODERN_REVISION = '2026-07-28';
const BRANCHES = [{ name: 'main' }, { name: 'feature/billing' }];
/** The gateway's own tools, listed beside a plugin's. */
const GATEWAY_TOOLS = ['vaubaan__request', 'vaubaan__get_mission_catalog'];

function githubRoutes() {
  return [
    {
      method: 'POST',
      url: MINT_URL,
      status: 201,
      body: {
        token: ACCOUNT_TOKEN,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        repositories: [{ id: 1, name: 'app', full_name: 'acme/app' }],
        permissions: { contents: 'read' },
      },
    },
    // The branches GitHub protects (`?protected=true`, rulesets included): none.
    {
      method: 'GET',
      url: /^https:\/\/api\.github\.com\/repos\/acme\/app\/branches\?protected=true&/,
      body: [],
    },
    {
      method: 'GET',
      url: /^https:\/\/api\.github\.com\/repos\/acme\/app\/branches/,
      body: BRANCHES,
    },
  ];
}

interface GithubInstance extends ExecutionInstance {
  readonly upstream: MockFetch;
  readonly github: AccountRecord;
  readonly logs: string[];
  issueGithub(trustLevels?: Readonly<Record<string, string>>): Promise<IssuedMission>;
}

async function githubInstance(env: Record<string, string> = {}): Promise<GithubInstance> {
  const upstream = mockFetch(githubRoutes());
  const logs: string[] = [];
  const instance = await executionInstance({
    plugins: [githubPlugin],
    env: {
      VAUBAAN_LOG_LEVEL: 'debug',
      ...env,
    },
    deps: { serviceFetch: upstream, logWrite: (_level, text) => logs.push(text) },
  });
  const { store } = instance.root;
  const github = await createGithubAccount(store, {
    firstUserId: instance.ada.id,
    displayName: 'acme-org',
    token: ACCOUNT_TOKEN,
    repository: 'acme/app',
    branches: ['main', 'feature/x'],
  });
  return {
    ...instance,
    upstream,
    github,
    logs,
    // Read the branch and the repository (github 7.0.0: the branch list sits at root).
    async issueGithub(
      trustLevels = {
        'github.read-code': 'careful',
        'github.read-meta': 'careful',
        'github.read-repository': 'careful',
      },
    ) {
      const result = await instance.root.missions.service.issue(instance.ada, {
        name: 'Read the app repository',
        accounts: [
          heldBy(
            instance.root.store,
            github.id,
            ['acme/app:main'],
            rightsAtTrustLevels(
              catalogOfPlugin(instance.root.registry.get('github')!.plugin),
              trustLevels as MacroActionTrustLevels,
            ),
          ),
        ],
      });
      if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
      return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
    },
  };
}

/** An MCP client whose HTTP goes straight to the door's handler. */
async function connect(
  instance: ExecutionInstance,
  token: string,
  options: { modern?: boolean; headers?: Record<string, string> } = {},
): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${TEST_PUBLIC_URL}/mcp`), {
    fetch: (input, init) => instance.root.execution.handlers.mcp(new Request(input, init)),
    requestInit: { headers: { Authorization: `Bearer ${token}`, ...options.headers } },
  });
  const client = new Client(
    { name: 'door-test', version: '1.0.0' },
    options.modern ? { versionNegotiation: { mode: { pin: MODERN_REVISION } } } : {},
  );
  await client.connect(transport);
  return client;
}

describe('execution door over HTTP: real GitHub plugin, mocked upstream', () => {
  let instance: GithubInstance;

  beforeEach(async () => {
    instance = await githubInstance();
  });
  afterEach(async () => {
    await instance.close();
  });

  for (const era of ['2025-era', MODERN_REVISION] as const) {
    it(`an MCP client (${era}) lists the tools and calls one through the gateway`, async () => {
      const mission = await instance.issueGithub();
      const client = await connect(instance, mission.token, { modern: era === MODERN_REVISION });

      const { tools } = await client.listTools();
      expect(tools.length).toBe(githubPlugin.tools.length + GATEWAY_TOOLS.length);
      expect(
        tools.every((t) => t.name.startsWith('github__') || GATEWAY_TOOLS.includes(t.name)),
      ).toBe(true);
      expect(tools.find((t) => t.name === 'github__list_branches')?.inputSchema).toMatchObject({
        type: 'object',
        required: ['owner', 'repo'],
      });

      const result = await client.callTool({
        name: 'github__list_branches',
        arguments: { owner: 'acme', repo: 'app' },
      });

      expect(result.isError ?? false).toBe(false);
      const [content] = result.content as { type: string; text: string }[];
      expect(JSON.parse(content?.text ?? 'null')).toEqual(BRANCHES);

      // The gateway sent the account's token upstream…
      const [api] = instance.upstream.calls;
      expect(api?.headers.authorization).toMatch(new RegExp(`${ACCOUNT_TOKEN}$`));
      // …and nothing of it reached the executor.
      expect(JSON.stringify(result)).not.toContain(ACCOUNT_TOKEN);

      const [entry] = await instance.root.store.audit.list({ missionId: mission.mission.id });
      expect(entry).toMatchObject({
        kind: 'call',
        tool: 'github__list_branches',
        account_id: instance.github.id,
        // The whole repository, not one of its branches: no item, the part names the root.
        resource_ref: null,
        parts: [
          {
            resource: 'acme/app',
            type: 'repository',
            action: 'github.read-repository',
            label: 'root',
          },
        ],
        decision: 'allowed',
        // The bytes of the call (Activity's Overview): its arguments up, its result down.
        request_bytes: jsonBytes({ owner: 'acme', repo: 'app' }),
      });
      expect(entry?.kind === 'call' && entry.response_bytes).toBeGreaterThan(
        JSON.stringify(BRANCHES).length,
      );
      await client.close();
    });
  }

  it('hands the client the whole refusal: code, fields and hint in the JSON-RPC error data', async () => {
    const mission = await instance.issueGithub({ 'github.read-code': 'careful' });
    const client = await connect(instance, mission.token);

    const outside = await client
      .callTool({
        name: 'github__get_file_contents',
        arguments: { owner: 'acme', repo: 'app', path: 'README.md', ref: 'feature/x' },
      })
      .catch((err: unknown) => err);
    expect(outside).toBeInstanceOf(ProtocolError);
    expect((outside as ProtocolError).code).toBe(-32603);
    const refused = (outside as ProtocolError).data as Record<string, unknown>;
    expect(refused).toMatchObject({
      code: 'label-not-in-mission',
      allowed_resources: [{ ref: 'acme/app:main' }],
    });
    expect(typeof refused.hint).toBe('string');
    expect(typeof refused.request_url).toBe('string');
    // The refusal names neither the ref nor the account the agent did not name (P852, B): the
    // request it raised cites the ref.
    expect(refused).not.toHaveProperty('cited_ref');
    expect(refused).not.toHaveProperty('account');
    const request = await instance.root.store.requests.getById(refused.request_id as string);
    expect(request).toMatchObject({
      sort: 'reach-resource',
      cited: { type: 'branch', ref: 'acme/app:feature/x' },
    });

    const write = await client
      .callTool({
        name: 'github__add_issue_comment',
        arguments: { owner: 'acme', repo: 'app', issue_number: 1, body: 'Hello' },
      })
      .catch((err: unknown) => err);
    const data = (write as ProtocolError).data as Record<string, unknown>;
    expect(data.code).toBe('action-not-granted');
    expect((data.missing_risks as string[]).length).toBeGreaterThan(0);
    expect(data.executed_slices).toBeDefined();
    expect(typeof data.hint).toBe('string');
    // Refused calls never reach GitHub.
    expect(instance.upstream.calls).toHaveLength(0);
    await client.close();
  });

  it("answers the bootstrap kit's `curl … tools/list` with plain JSON", async () => {
    const mission = await instance.issueGithub();
    const { status, headers, body } = await instance.rpc(mission.token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    expect(status).toBe(200);
    expect(headers.get('content-type')).toContain('application/json');
    expect((body.result?.tools as unknown[]).length).toBe(
      githubPlugin.tools.length + GATEWAY_TOOLS.length,
    );
  });

  it('is stateless: GET and DELETE open or close nothing', async () => {
    const mission = await instance.issueGithub();
    for (const method of ['GET', 'DELETE']) {
      const response = await instance.root.execution.handlers.mcp(
        new Request(`${TEST_PUBLIC_URL}/mcp`, {
          method,
          headers: { authorization: `Bearer ${mission.token}` },
        }),
      );
      expect(response.status).toBe(405);
    }
  });

  describe('tools/list and the catalog', () => {
    it('lists only the services the mission holds an account and an accepted risk for', async () => {
      const githubOnly = await instance.issueGithub();
      const depotOnly = await instance.issue({ policy: [line('depot.read')] });

      const list = async (mission: IssuedMission) => {
        const { body } = await instance.rpc(mission.token, {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
        });
        return (body.result?.tools as { name: string }[]).map((t) => t.name);
      };

      expect(
        (await list(githubOnly)).every(
          (name) => name.startsWith('github__') || GATEWAY_TOOLS.includes(name),
        ),
      ).toBe(true);
      expect((await list(depotOnly)).sort()).toEqual([
        'depot__create_space',
        'depot__purge',
        'depot__read_item',
        'depot__regions',
        'depot__whoami',
        'depot__write_item',
        'vaubaan__get_mission_catalog',
        'vaubaan__request',
      ]);
    });

    it('GET /mcp/catalog: tool surface, callable set, resources with env labels, remaining budget', async () => {
      const mission = await instance.issue({
        policy: [line('depot.read', 5), line('depot.write', 2)],
        spaces: ['app-staging', 'scratch'],
      });
      await instance.call(mission, 'depot__read_item', { space: 'scratch' });
      await instance.call(mission, 'depot__read_item', { space: 'scratch' });

      const response = await instance.root.execution.handlers.catalog(
        new Request(`${TEST_PUBLIC_URL}/mcp/catalog`, {
          headers: { authorization: `Bearer ${mission.token}` },
        }),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const catalog = (await response.json()) as MissionCatalog;

      expect(catalog.mission).toMatchObject({ id: mission.mission.id, state: 'active' });
      // The mission's own period is its anchor, never ending; each right reloads on its own.
      expect(catalog.mission.period?.end).toBeNull();
      const tomorrow = new Date(Date.parse(mission.mission.periodAnchor) + 86_400_000);
      expect(catalog.budget.map((line) => line.resets_at)).toEqual([
        tomorrow.toISOString(),
        tomorrow.toISOString(),
      ]);
      const { tools } = catalog;
      // The whole surface of the instance, with what this mission can call flagged.
      expect(tools.some((t) => t.service === 'github' && !t.callable)).toBe(true);
      // An SDK 6 tool none of whose actions the mission grants is not callable (handbook
      // execution-door, `grantedActionsOf`): purge, whoami and create_space are left out.
      expect(
        tools
          .filter((t) => t.callable)
          .map((t) => t.name)
          .sort(),
      ).toEqual([
        'depot__read_item',
        'depot__regions',
        'depot__write_item',
        'vaubaan__get_mission_catalog',
        'vaubaan__request',
      ]);
      expect([...catalog.callable_tools].sort()).toEqual(
        tools
          .filter((t) => t.callable)
          .map((t) => t.name)
          .sort(),
      );
      // SDK 6 has no `Resource.env` (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
      // `env` is a rule field of the space, not a service label; the catalog names none.
      expect(catalog.accounts).toEqual([
        {
          id: instance.account.id,
          service: 'depot',
          name: 'Depot main',
          status: 'active',
          resources: [
            { ref: 'app-staging', display_name: 'app-staging' },
            { ref: 'scratch', display_name: 'scratch' },
          ],
          // The label the mission holds and its rule (spec §4.1 "Catalog", P893).
          labels: [
            {
              type: 'space',
              labels: ['mission-1'],
              rules: [
                {
                  rank: 1,
                  label: 'mission-1',
                  operator: 'or',
                  when: [
                    { field: 'identifier', glob: 'app-staging', negated: false },
                    { field: 'identifier', glob: 'scratch', negated: false },
                  ],
                },
              ],
            },
          ],
        },
      ]);
      expect(catalog.budget).toEqual([
        expect.objectContaining({ risk_id: 'depot.read', quota: 5, consumed: 2, remaining: 3 }),
        expect.objectContaining({
          risk_id: 'depot.write',
          quota: 2,
          consumed: 0,
          remaining: 2,
          gate: 'auto',
        }),
      ]);
    });

    it('the catalog needs the mission token and refuses an inactive mission', async () => {
      const mission = await instance.issue({ policy: [line('depot.read')] });
      const get = (headers: Record<string, string>) =>
        instance.root.execution.handlers.catalog(
          new Request(`${TEST_PUBLIC_URL}/mcp/catalog`, { headers }),
        );
      expect((await get({})).status).toBe(401);

      await instance.root.missions.service.revoke(instance.ada, mission.mission.id);
      const refused = await get({ authorization: `Bearer ${mission.token}` });
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({
        error: { data: { code: 'mission-revoked' } },
      });
    });

    it('the catalog tool returns what GET /mcp/catalog answers for the same key, counting nothing', async () => {
      const mission = await instance.issue({
        policy: [line('depot.read', 5)],
        spaces: ['scratch'],
      });
      await instance.call(mission, 'depot__read_item', { space: 'scratch' });
      const viaTool = await instance.rpc(mission.token, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'vaubaan__get_mission_catalog', arguments: {} },
      });
      const result = viaTool.body.result as {
        isError?: boolean;
        content: { type: string; text: string }[];
        structuredContent: unknown;
      };
      expect(result.isError ?? false).toBe(false);
      expect(JSON.parse(result.content[0]?.text ?? 'null')).toEqual(result.structuredContent);

      const response = await instance.root.execution.handlers.catalog(
        new Request(`${TEST_PUBLIC_URL}/mcp/catalog`, {
          headers: { authorization: `Bearer ${mission.token}` },
        }),
      );
      const endpoint = (await response.json()) as MissionCatalog;
      expect(result.structuredContent).toEqual(endpoint);
      // No label's limit moved: one read counted, the catalog call none.
      expect(endpoint.budget).toEqual([
        expect.objectContaining({ risk_id: 'depot.read', consumed: 1, remaining: 4 }),
      ]);
      // Audited like the other host tools.
      const entries = await instance.root.store.audit.list({ missionId: mission.mission.id });
      expect(
        entries.find((e) => e.kind === 'call' && e.tool === 'vaubaan__get_mission_catalog'),
      ).toMatchObject({ decision: 'allowed' });

      const refused = await instance.rpc(mission.token, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'vaubaan__get_mission_catalog', arguments: { mission: 'other' } },
      });
      expect(refused.body.result).toMatchObject({ isError: true });
    });

    it('the catalog tool answers mission-revoked to a revoked mission, as the endpoint does', async () => {
      const mission = await instance.issue({ policy: [line('depot.read')] });
      await instance.root.missions.service.revoke(instance.ada, mission.mission.id);
      const viaTool = await instance.rpc(mission.token, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'vaubaan__get_mission_catalog', arguments: {} },
      });
      expect(viaTool.body.error?.data).toMatchObject({ code: 'mission-revoked' });
    });

    it('the catalog names the label position of each resource and budget line when an account has several', async () => {
      // Ported from resource-sets.test.ts (5.x `twin`): the Depot sorts its spaces by `env`
      // into two labels, the mission picks both; each resource and each line names its holding.
      sortAccount(instance.root.store, instance.account.id, {
        level: 'space',
        labels: {
          staging: {
            when: ['env staging'],
            rights: { 'depot.read': { gate: 'auto', quota: 100 } },
          },
          prod: { when: ['env prod'], rights: { 'depot.read': { gate: 'auto', quota: 5 } } },
        },
      });
      const issued = await instance.root.missions.service.issue(instance.ada, {
        name: 'Two labels',
        accounts: [{ account_id: instance.account.id, labels: ['staging', 'prod'] }],
      });
      if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
      const response = await instance.root.execution.handlers.catalog(
        new Request(`${TEST_PUBLIC_URL}/mcp/catalog`, {
          headers: { authorization: `Bearer ${issued.token.secret}` },
        }),
      );
      const catalog = (await response.json()) as {
        accounts: { resources: { ref: string; holding?: string }[] }[];
        budget: { risk_id: string; quota: number; holding?: string }[];
      };
      const resources = catalog.accounts.flatMap((a) => a.resources);
      expect(resources.map((r) => [r.ref, r.holding])).toEqual(
        expect.arrayContaining([
          ['app-staging', 'holding 1'],
          ['scratch', 'holding 1'],
          ['app-prod', 'holding 2'],
        ]),
      );
      expect(catalog.budget.map((b) => [b.risk_id, b.quota, b.holding])).toEqual([
        ['depot.read', 100, 'holding 1'],
        ['depot.read', 5, 'holding 2'],
      ]);
    });
  });

  describe('bearer dispatch — the three credentials never cross over (spec §6)', () => {
    const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

    it('no bearer, a malformed one, an unknown one and a rotated one are 401, all alike', async () => {
      const mission = await instance.issueGithub();
      const rotated = await instance.root.missions.service.rotate(instance.ada, mission.mission.id);
      if (!rotated.ok) throw new Error('rotate refused');

      const missing = await instance.rpc(null, LIST);
      expect(missing.status).toBe(401);
      expect(missing.headers.get('www-authenticate')).toContain('Bearer');
      expect(missing.body.error?.code).toBe(-32001);

      const wrongSecret = `vbn_live_${mission.prefix}_${'x'.repeat(32)}`;
      for (const bearer of ['garbage', `vbn_live_ZZZZZZZZ_${'y'.repeat(32)}`, wrongSecret]) {
        const unknown = await instance.rpc(bearer, LIST);
        expect(unknown.status).toBe(401);
        expect(unknown.body.error?.message).toBe('unknown or revoked bearer.');
      }
      // The token replaced by rotation stops authenticating at once; the new one works.
      expect((await instance.rpc(mission.token, LIST)).status).toBe(401);
      expect((await instance.rpc(rotated.token.secret, LIST)).status).toBe(200);
    });

    // A web session presented here (cookie or bearer) is refused with wrong-credential-kind:
    // `credential-separation.test.ts` › "refuses a web session at the execution door".
    it('refuses a browser origin other than the instance', async () => {
      const mission = await instance.issueGithub();
      const foreign = await instance.rpc(mission.token, LIST, { origin: 'https://evil.example' });
      expect(foreign.status).toBe(403);
      const own = await instance.rpc(mission.token, LIST, { origin: TEST_PUBLIC_URL });
      expect(own.status).toBe(200);
    });
  });

  describe('token verification and rate limits', () => {
    const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const wrongSecret = (prefix: string, i: number, fill = 'a') =>
      `vbn_live_${prefix}_${String(i).padStart(32, fill)}`;

    /** The stored proof of a token, as the store holds it right now. */
    const storedHash = (of: GithubInstance, prefix: string) =>
      of.root.store.db
        .prepare('SELECT hash, hash_alg FROM mission_tokens WHERE prefix = ?')
        .get(prefix) as { hash: string; hash_alg: string };

    it('remembers no verification: a revocation is seen on the very next call', async () => {
      const mission = await instance.issueGithub();
      expect(storedHash(instance, mission.prefix)).toEqual({
        hash: digestApiKey(mission.token),
        hash_alg: 'sha256',
      });
      const burst = await Promise.all(
        Array.from({ length: 8 }, () => instance.rpc(mission.token, LIST)),
      );
      expect(burst.every((r) => r.status === 200)).toBe(true);

      await instance.root.missions.service.revoke(instance.ada, mission.mission.id);
      const after = await instance.rpc(mission.token, LIST);
      expect(after.body.error?.data).toMatchObject({ code: 'mission-revoked' });
    });

    it('answers 401 to every wrong secret on a real prefix, never 429, and the agent is never held', async () => {
      const mission = await instance.issueGithub();
      for (let i = 0; i < 40; i++) {
        expect((await instance.rpc(wrongSecret(mission.prefix, i), LIST)).status).toBe(401);
      }
      // No trusted proxy here: every caller shares one address. It does not matter any more.
      expect((await instance.rpc(mission.token, LIST)).status).toBe(200);
    });

    it('a row an earlier build stored as argon2id authenticates nothing (migration 0027 revoked them)', async () => {
      const mission = await instance.issueGithub();
      instance.root.store.db
        .prepare("UPDATE mission_tokens SET hash = ?, hash_alg = 'argon2id' WHERE prefix = ?")
        .run('$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA', mission.prefix);
      expect((await instance.rpc(mission.token, LIST)).status).toBe(401);
    });

    it('applies the surface rate limit per mission, not per agent', async () => {
      const limited = await githubInstance({ VAUBAAN_MCP_RATE_LIMIT_PER_MINUTE: '3' });
      try {
        const one = await limited.issue({ policy: [line('depot.read')], name: 'one' });
        const two = await limited.issue({ policy: [line('depot.read')], name: 'two' });
        for (const agent of ['a', 'b', 'c']) {
          const ok = await limited.rpc(one.token, LIST, { 'x-vaubaan-agent': agent });
          expect(ok.status).toBe(200);
        }
        const over = await limited.rpc(one.token, LIST, { 'x-vaubaan-agent': 'd' });
        expect(over.status).toBe(429);
        expect(Number(over.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
        expect(over.body.error).toMatchObject({
          code: SURFACE_RATE_LIMITED_RPC_CODE,
          data: { retry_after_seconds: expect.any(Number) as number },
        });
        // Another mission has its own window.
        expect((await limited.rpc(two.token, LIST)).status).toBe(200);
      } finally {
        await limited.close();
      }
    });
  });

  it('rejects a call whose arguments JSON cannot carry (`1e999`): the approver would have read `null`', async () => {
    const mission = await instance.issueGithub({ 'github.read-code': 'careful' });
    // Written by hand: `JSON.stringify` would already have turned the number into `null`.
    const body =
      '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"github__list_branches",' +
      '"arguments":{"owner":"acme","repo":"app","per_page":1e999}}}';
    const response = await instance.root.execution.handlers.mcp(
      new Request('https://gateway.example.com/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${mission.token}`,
        },
        body,
      }),
    );
    const answer = (await response.json()) as { error?: { code: number; message: string } };
    expect(answer.error?.code).toBe(-32602);
    expect(answer.error?.message).toContain("argument 'per_page' is Infinity");
    expect(instance.upstream.calls).toHaveLength(0);
    const [entry] = await instance.root.store.audit.list({ kind: 'call' });
    expect(entry).toMatchObject({ decision: 'refused', refusal_code: null });
  });

  it('writes no secret and no argument to the logs: token by prefix, arguments by hash', async () => {
    const mission = await instance.issueGithub();
    await instance.rpc(mission.token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'github__get_file_contents',
        arguments: { owner: 'acme', repo: 'app', path: 'secrets/prod.env', ref: 'main' },
      },
    });
    await instance.call(mission, 'github__list_branches', { owner: 'acme', repo: 'app' });

    const all = instance.logs.join('');
    const secret = mission.token.slice(mission.token.lastIndexOf('_') + 1);
    expect(all).toContain('tools/call');
    expect(all).toContain(mission.prefix);
    expect(all).not.toContain(secret);
    expect(all).not.toContain(ACCOUNT_TOKEN);
    expect(all).not.toContain('secrets/prod.env');
    expect(all).not.toContain('BEGIN PRIVATE KEY');
    expect(all).not.toContain('github-app-client-secret-never-sent');
    expect(all).toMatch(/"arguments_hash":"[0-9a-f]{64}"/);
  });
});
