/**
 * Execution and discovery (`execute.ts`, `reach.ts`) against `mockFetch` : what leaves
 * for GitHub, in what order, and what comes back. A secret's value is sealed with the
 * organization's public key and is in no request but the sealed box, no answer and no
 * refusal. No test reaches GitHub.
 */
import sodium from 'libsodium-wrappers-sumo';
import { beforeAll, describe, expect, test } from 'vitest';

import { discoveredList, type ExecuteContext, type McpToolResult } from '@vaubaan/plugin-sdk';
import {
  mockFetch,
  type MockFetch,
  type MockRoute,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import underTest, {
  EXAMPLE_SECRET,
  EXAMPLE_VARIABLE,
  GITHUB_API_BASE,
  ORGANIZATION_FIELD,
  SERVICE_ID,
  TOKEN_FIELD,
  TOOL,
  discoverGithubOrgResources,
  githubOrgPlugin,
  sealForGithub,
} from '../../src/index.ts';

const API = `${GITHUB_API_BASE}/orgs/acme/actions`;
const TOKEN = `github_pat_${'a'.repeat(40)}`;
/** A value no request but the sealed box, no answer and no refusal may hold. */
const VALUE = 'npm_SECRET-VALUE-MARKER-9d2c';

const ctx = (fetch: MockFetch): ExecuteContext =>
  executeContextOf(underTest, {
    credential: {
      kind: 'api-key',
      fields: { [TOKEN_FIELD]: TOKEN, [ORGANIZATION_FIELD]: 'acme' },
      metadata: {},
    },
    fetch,
    resources: [EXAMPLE_SECRET, EXAMPLE_VARIABLE],
  });

const run = (fetch: MockFetch, tool: string, args: Record<string, unknown>) =>
  githubOrgPlugin.execute(ctx(fetch), tool, args);

const json = (r: McpToolResult): Record<string, unknown> =>
  JSON.parse((r.content[0] as { text: string }).text) as Record<string, unknown>;

const writes = (fetch: MockFetch) =>
  fetch.calls
    .filter((c) => c.method !== 'GET')
    .map((c) => ({
      at: `${c.method} ${new URL(c.url).pathname}`,
      body: JSON.parse(String(c.body)) as unknown,
    }));

const sent = (fetch: MockFetch) =>
  fetch.calls.map((c) => `${c.url} ${String(c.body ?? '')}`).join('\n');

let keys: { publicKey: Uint8Array; privateKey: Uint8Array };
let publicKeyBase64: string;
beforeAll(async () => {
  await sodium.ready;
  keys = sodium.crypto_box_keypair();
  publicKeyBase64 = sodium.to_base64(keys.publicKey, sodium.base64_variants.ORIGINAL);
});

const opened = (sealed: string): string =>
  sodium.to_string(
    sodium.crypto_box_seal_open(
      sodium.from_base64(sealed, sodium.base64_variants.ORIGINAL),
      keys.publicKey,
      keys.privateKey,
    ),
  );

const publicKey = (): MockRoute => ({
  method: 'GET',
  url: `${API}/secrets/public-key`,
  body: { key_id: '012345', key: publicKeyBase64 },
});
const repo = (name: string, id: number, owner = 'acme'): MockRoute => ({
  method: 'GET',
  url: `${GITHUB_API_BASE}/repos/acme/${name}`,
  body: { id, name, owner: { login: owner } },
});
const notFound = (url: string): MockRoute => ({
  method: 'GET',
  url,
  status: 404,
  body: { message: 'Not Found' },
});

describe("A secret's value is sealed with the organization's public key before it leaves the gateway", () => {
  test('a new secret given no reach : read by no repository, the value sealed, only the box sent', async () => {
    const fetch = mockFetch([
      notFound(`${API}/secrets/NEW_KEY`),
      publicKey(),
      { method: 'PUT', url: `${API}/secrets/NEW_KEY`, status: 201, body: {} },
    ]);
    const result = await run(fetch, TOOL.setSecret, { name: 'new_key', value: VALUE });
    expect(result.isError ?? false).toBe(false);
    const [put] = writes(fetch);
    expect(put?.at).toBe('PUT /orgs/acme/actions/secrets/NEW_KEY');
    const body = put?.body as Record<string, unknown>;
    expect(body).toMatchObject({
      key_id: '012345',
      visibility: 'selected',
      selected_repository_ids: [],
    });
    expect(opened(String(body.encrypted_value))).toBe(VALUE);
    expect(sent(fetch)).not.toContain(VALUE);
    expect(json(result)).toMatchObject({
      done: 'created',
      secret: 'NEW_KEY',
      visibility: 'selected',
      repositories: [],
    });
    expect(JSON.stringify(result)).not.toContain(VALUE);
  });

  test('an existing secret given no reach keeps its own : the repositories that read it are sent again', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/secrets/DEPLOY_KEY`,
        body: { name: 'DEPLOY_KEY', visibility: 'selected' },
      },
      {
        method: 'GET',
        url: /\/secrets\/DEPLOY_KEY\/repositories/,
        body: {
          total_count: 2,
          repositories: [
            { id: 7, full_name: 'acme/web' },
            { id: 9, full_name: 'acme/api' },
          ],
        },
      },
      publicKey(),
      { method: 'PUT', url: `${API}/secrets/DEPLOY_KEY`, status: 204 },
    ]);
    const result = await run(fetch, TOOL.setSecret, { name: 'DEPLOY_KEY', value: VALUE });
    expect(json(result)).toMatchObject({ done: 'updated', visibility: 'selected' });
    expect(writes(fetch)[0]?.body).toMatchObject({
      visibility: 'selected',
      selected_repository_ids: [7, 9],
    });
  });

  test('an existing secret every repository reads keeps it, no repository looked up', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/secrets/DEPLOY_KEY`,
        body: { name: 'DEPLOY_KEY', visibility: 'all' },
      },
      publicKey(),
      { method: 'PUT', url: `${API}/secrets/DEPLOY_KEY`, status: 204 },
    ]);
    await run(fetch, TOOL.setSecret, { name: 'DEPLOY_KEY', value: VALUE });
    const body = writes(fetch)[0]?.body as Record<string, unknown>;
    expect(body.visibility).toBe('all');
    expect(body).not.toHaveProperty('selected_repository_ids');
  });

  test('the public key that is not 32 bytes refuses ; nothing written, the value nowhere', async () => {
    await expect(sealForGithub(VALUE, 'AAAA')).rejects.toThrow(/not 32/);
    const fetch = mockFetch([
      notFound(`${API}/secrets/A`),
      { method: 'GET', url: `${API}/secrets/public-key`, body: { key_id: '1', key: 'AAAA' } },
    ]);
    const error = await run(fetch, TOOL.setSecret, { name: 'A', value: VALUE }).catch(
      (e: unknown) => e,
    );
    expect(String(error)).not.toContain(VALUE);
    expect(writes(fetch)).toEqual([]);
  });
});

describe('Which repositories read a secret or a variable', () => {
  test("named 'owner/name' : each looked up for its id before anything is written", async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/secrets/DEPLOY_KEY`, body: { visibility: 'all' } },
      repo('web', 7),
      repo('api', 9),
      publicKey(),
      { method: 'PUT', url: `${API}/secrets/DEPLOY_KEY`, status: 204 },
    ]);
    const result = await run(fetch, TOOL.setSecret, {
      name: 'DEPLOY_KEY',
      value: VALUE,
      visibility: 'selected',
      repositories: ['acme/web', 'acme/api'],
    });
    expect(json(result)).toMatchObject({
      visibility: 'selected',
      repositories: ['acme/web', 'acme/api'],
    });
    expect(writes(fetch)[0]?.body).toMatchObject({ selected_repository_ids: [7, 9] });
  });

  test('a repository GitHub does not show, or owned elsewhere, declines the call ; nothing written', async () => {
    for (const routes of [
      [notFound(`${GITHUB_API_BASE}/repos/acme/gone`)],
      [{ ...repo('gone', 3, 'someone-else') }],
    ]) {
      const fetch = mockFetch([
        {
          method: 'GET',
          url: `${API}/variables/REGION`,
          body: { name: 'REGION', visibility: 'selected' },
        },
        ...routes,
      ]);
      const result = await run(fetch, TOOL.setVariableRepositories, {
        name: 'REGION',
        repositories: ['acme/gone'],
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).toMatch(/Nothing was changed/);
      expect(writes(fetch)).toEqual([]);
    }
  });

  test('the whole list of a selected secret is set ; one read by every repository is declined with the way to change it', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/secrets/DEPLOY_KEY`,
        body: { visibility: 'selected' },
        times: 1,
      },
      repo('web', 7),
      { method: 'PUT', url: `${API}/secrets/DEPLOY_KEY/repositories`, status: 204 },
      { method: 'GET', url: `${API}/secrets/DEPLOY_KEY`, body: { visibility: 'private' } },
    ]);
    const done = await run(fetch, TOOL.setSecretRepositories, {
      name: 'DEPLOY_KEY',
      repositories: ['acme/web'],
    });
    expect(json(done)).toMatchObject({ visibility: 'selected', repositories: ['acme/web'] });
    expect(writes(fetch)).toEqual([
      {
        at: 'PUT /orgs/acme/actions/secrets/DEPLOY_KEY/repositories',
        body: { selected_repository_ids: [7] },
      },
    ]);
    const declined = await run(fetch, TOOL.setSecretRepositories, {
      name: 'DEPLOY_KEY',
      repositories: [],
    });
    expect(declined.isError).toBe(true);
    expect(JSON.stringify(declined)).toMatch(
      /every private repository of acme.*set_secret, with its value/,
    );
    expect(writes(fetch)).toHaveLength(1);
  });

  test('the repositories that read one are listed by name', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/variables\/REGION\/repositories\?per_page=10/,
        body: { total_count: 1, repositories: [{ id: 7, full_name: 'acme/web' }] },
      },
    ]);
    const result = await run(fetch, TOOL.listVariableRepositories, {
      name: 'REGION',
      per_page: 10,
    });
    expect(json(result)).toEqual({
      variable: 'REGION',
      total_count: 1,
      repositories: ['acme/web'],
    });
  });
});

describe('variables', () => {
  test('an existing variable is updated in place ; its reach changes only when given', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/variables/REGION`,
        body: { name: 'REGION', value: 'us', visibility: 'all' },
      },
      { method: 'PATCH', url: `${API}/variables/REGION`, status: 204 },
    ]);
    const result = await run(fetch, TOOL.setVariable, { name: 'REGION', value: 'eu' });
    expect(writes(fetch)).toEqual([
      { at: 'PATCH /orgs/acme/actions/variables/REGION', body: { value: 'eu' } },
    ]);
    expect(json(result)).toEqual({ done: 'updated', variable: 'REGION', visibility: 'all' });
  });

  test('a variable GitHub does not have is created, read by no repository unless told', async () => {
    const fetch = mockFetch([
      notFound(`${API}/variables/TARGET`),
      { method: 'POST', url: `${API}/variables`, status: 201, body: {} },
    ]);
    await run(fetch, TOOL.setVariable, { name: 'TARGET', value: 'prod' });
    expect(writes(fetch)).toEqual([
      {
        at: 'POST /orgs/acme/actions/variables',
        body: {
          name: 'TARGET',
          value: 'prod',
          visibility: 'selected',
          selected_repository_ids: [],
        },
      },
    ]);
  });

  test('read with its value ; deleted by name', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/variables/REGION`,
        body: {
          name: 'REGION',
          value: 'eu',
          visibility: 'private',
          selected_repositories_url: 'x',
        },
      },
      { method: 'DELETE', url: `${API}/variables/REGION`, status: 204 },
    ]);
    expect(json(await run(fetch, TOOL.getVariable, { name: 'REGION' }))).toEqual({
      name: 'REGION',
      value: 'eu',
      visibility: 'private',
    });
    expect(json(await run(fetch, TOOL.deleteVariable, { name: 'REGION' }))).toEqual({
      done: 'deleted',
      variable: 'REGION',
    });
  });
});

describe('An agent lists the secret names (never a value) and the variables with their values, and which repositories read each', () => {
  test('the listings answer names, reach and dates ; variables with their values', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/actions\/secrets\?/,
        body: {
          total_count: 1,
          secrets: [
            {
              name: 'DEPLOY_KEY',
              visibility: 'selected',
              created_at: 'c',
              updated_at: 'u',
              value: VALUE,
            },
          ],
        },
      },
      {
        method: 'GET',
        url: /\/actions\/variables(\?|$)/,
        body: { total_count: 1, variables: [{ name: 'REGION', value: 'eu', visibility: 'all' }] },
      },
    ]);
    const secrets = await run(fetch, TOOL.listSecrets, { per_page: 50, page: 2 });
    expect(json(secrets)).toEqual({
      total_count: 1,
      secrets: [{ name: 'DEPLOY_KEY', visibility: 'selected', created_at: 'c', updated_at: 'u' }],
    });
    expect(JSON.stringify(secrets)).not.toContain(VALUE);
    expect(fetch.calls[0]?.url).toBe(`${API}/secrets?per_page=50&page=2`);
    expect(json(await run(fetch, TOOL.listVariables, {}))).toMatchObject({
      variables: [{ name: 'REGION', value: 'eu', visibility: 'all' }],
    });
  });

  test('a write GitHub refuses for a missing permission names the one to add', async () => {
    const fetch = mockFetch([
      {
        method: 'DELETE',
        url: `${API}/secrets/DEPLOY_KEY`,
        status: 403,
        body: { message: 'Resource not accessible by personal access token' },
      },
    ]);
    const result = await run(fetch, TOOL.deleteSecret, { name: 'DEPLOY_KEY' });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toMatch(/Add Secrets: Read and write to the token/);
  });
});

describe('Connecting a github-org account lists its secret names and variable names as the items a mission ticks', () => {
  test('discovery : the organization first, then each in its store under it, its visibility a rule field', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/actions\/secrets\?per_page=100&page=1$/,
        body: {
          secrets: [
            { name: 'DEPLOY_KEY', visibility: 'selected' },
            { name: 'NPM_TOKEN', visibility: 'all' },
            { name: 'bad name' },
          ],
        },
      },
      {
        method: 'GET',
        url: /\/actions\/variables\?per_page=30&page=1$/,
        body: { variables: [{ name: 'DEPLOY_KEY', value: 'x', visibility: 'private' }] },
      },
    ]);
    const found = await discoverGithubOrgResources(ctx(fetch));
    expect(found).toEqual([
      { service: SERVICE_ID, ref: 'acme', displayName: 'acme', type: 'organization' },
      {
        service: SERVICE_ID,
        ref: 'secrets:DEPLOY_KEY',
        displayName: 'DEPLOY_KEY',
        level: 'secret',
        type: 'secret',
        parent: 'acme',
        fields: { visibility: 'selected' },
        metadata: { kind: 'secret', visibility: 'selected' },
      },
      {
        service: SERVICE_ID,
        ref: 'secrets:NPM_TOKEN',
        displayName: 'NPM_TOKEN',
        level: 'secret',
        type: 'secret',
        parent: 'acme',
        fields: { visibility: 'all' },
        metadata: { kind: 'secret', visibility: 'all' },
      },
      {
        service: SERVICE_ID,
        ref: 'variables:DEPLOY_KEY',
        displayName: 'DEPLOY_KEY',
        level: 'variable',
        type: 'variable',
        parent: 'acme',
        fields: { visibility: 'private' },
        metadata: { kind: 'variable', visibility: 'private' },
      },
    ]);
  });

  test('discovery reads every page, up to its bound', async () => {
    const page = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ name: `S_${i}_${n}`, visibility: 'selected' }));
    const fetch = mockFetch([
      { method: 'GET', url: /secrets\?per_page=100&page=1$/, body: { secrets: page(100) } },
      { method: 'GET', url: /secrets\?per_page=100&page=2$/, body: { secrets: page(3) } },
      { method: 'GET', url: /variables\?/, body: { variables: [] } },
    ]);
    const found = await discoverGithubOrgResources(ctx(fetch));
    expect(Array.isArray(found)).toBe(true); // whole: no store stopped on a full page
    expect(found).toHaveLength(104); // the organization, then 103 secrets
  });

  test('a store the page limit stops on a full page cuts the list : no item it did not see is gone', async () => {
    const page = (kind: string, size: number, url: string) =>
      Array.from({ length: size }, (_, i) => ({
        name: `${kind}_${i}_${/page=(\d+)$/.exec(url)?.[1] ?? '0'}`,
        visibility: 'selected',
      }));
    for (const full of ['secrets', 'variables'] as const) {
      const fetch = mockFetch([
        {
          method: 'GET',
          url: /secrets\?/,
          respond: (call) => ({ secrets: page('S', full === 'secrets' ? 100 : 1, call.url) }),
        },
        {
          method: 'GET',
          url: /variables\?/,
          respond: (call) => ({ variables: page('V', full === 'variables' ? 30 : 1, call.url) }),
        },
      ]);
      const found = await discoverGithubOrgResources(ctx(fetch));
      expect(found, full).toMatchObject({ truncated: true });
      // The organization, then 1000 secrets and one variable, or one secret and 1020 variables.
      expect(discoveredList(found).resources, full).toHaveLength(full === 'secrets' ? 1002 : 1022);
    }
  });
});
