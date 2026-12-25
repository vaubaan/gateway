/**
 * Mandatory suite of the `upstash-redis` plugin : the SDK kit, the split's
 * conventions (database resolution against the account's resources, verb
 * routing of `execute`), the credential spec, `execute` and
 * `discoverResources` against `mockFetch`.
 *
 * The per-tool action expectations live in `parts-by-tool.test.ts`.
 * No test ever reaches the network : an unmatched request rejects.
 */
import { describe, expect, test, vi } from 'vitest';

import {
  CredentialKindMismatch,
  discoveredList,
  type ExecuteContext,
  type PartsAccount,
  type PluginLogger,
  type Resource,
  UpstreamProtocolError,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  mockFetch,
  type ToolSamples,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import underTest, {
  basicAuthHeader,
  partsOfUpstashRedis,
  LIST_DATABASES_NOTE,
  MAX_DISCOVERED_DATABASES,
  redactDatabases,
  upstashAuth,
  upstashRedisCredential,
  upstashRedisPlugin,
  UPSTASH_MANAGEMENT_API,
} from '../../src/index.ts';
import { named } from './named.ts';

const cache: Resource = {
  service: 'upstash-redis',
  ref: 'db-abc-123',
  displayName: 'app-cache',
};
const queue: Resource = {
  service: 'upstash-redis',
  ref: 'db-def-456',
  displayName: 'app-queue',
};
const foreign: Resource = { service: 'github', ref: 'acme/app', displayName: 'acme/app' };
/** The account, the root the account tools sit on. */
const account: Resource = {
  service: 'upstash-redis',
  ref: 'ops@acme.com',
  type: 'account',
  displayName: 'ops@acme.com',
};

/** Where a refusal sends the agent: it names no database. */
const PICK_HINT = 'upstash_redis__list_databases lists the ones you can name.';

const credential = {
  kind: 'api-key' as const,
  fields: { email: 'ops@acme.com', api_key: 'upstash_key_123' },
  metadata: {},
};

const EXPECTED_BASIC = `Basic ${Buffer.from('ops@acme.com:upstash_key_123').toString('base64')}`;

function ctx(
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = [cache],
  logger?: PluginLogger,
): ExecuteContext {
  return executeContextOf(underTest, {
    credential,
    fetch,
    resources,
    ...(logger ? { logger } : {}),
  });
}

const DATABASE_URL = `${UPSTASH_MANAGEMENT_API}/redis/database/db-abc-123`;
const REST_URL = 'https://us1-app-cache.upstash.io';

/** The Management API answer `execute` reads the REST endpoint and token from. */
const databaseRoute = {
  method: 'GET',
  url: DATABASE_URL,
  body: {
    database_id: 'db-abc-123',
    database_name: 'app-cache',
    rest_url: REST_URL,
    rest_token: 'AXxxRestToken',
    read_only_rest_token: 'AXxxReadOnly',
    password: 'pw',
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Structural kit
// ─────────────────────────────────────────────────────────────────────────────

describe('upstash-redis plugin — structural kit', () => {
  // The identifier proof runs the plugin's own `examples` (`src/examples.ts`), each sample
  // with its resources.
  const SAMPLES: ToolSamples = upstashRedisPlugin.examples;

  // What is executed is what was split (SDK kit) : every string argument of
  // every sample above is fed the hostile identifiers, through `parts` and
  // through `execute`. The finer cases are in this plugin's identifier tests.
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(upstashRedisPlugin, SAMPLES, {
      resources: [cache, foreign],
      context: (fetch, resources) => ctx(fetch, resources),
    });
    expect(report.toolsChecked).toBe(21);
    // Found by running the samples : the arguments that are a segment of a request path.
    expect([...new Set(report.pathIdentifiers.map((p) => p.argument))].sort()).toEqual([
      'databaseId',
    ]);
    // Whatever the split refused, execute sent nothing for.
    expect(report.refusedBySplit).toBeGreaterThan(0);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedBySplit);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Split conventions (the per-tool action expectations are in parts-by-tool.test.ts)
// ─────────────────────────────────────────────────────────────────────────────

describe('partsOfUpstashRedis — database resolution against the account resources', () => {
  /** The parts of a call, each as `resource:action`. */
  const partsAt = (
    tool: string,
    args: Record<string, unknown>,
    resources: readonly Resource[],
    account?: PartsAccount,
  ) => {
    const out = partsOfUpstashRedis(tool, args, resources, account);
    if ('declined' in out) throw new Error(out.declined);
    return out.parts.map((part) => `${part.resource}:${part.action}`);
  };
  const R = (db: string) => [
    `${db}:upstash-redis.read-database-metadata`,
    `${db}:upstash-redis.read-data`,
  ];

  test('a call naming no database is refused, even with one Upstash resource given', () => {
    const missing = {
      declined:
        'databaseId: argument missing; name one with databaseId. upstash_redis__list_databases lists the ones you can name.',
    };
    expect(partsOfUpstashRedis('upstash_redis__get', { key: 'k' }, [cache, foreign])).toEqual(
      missing,
    );
    expect(partsOfUpstashRedis('upstash_redis__get_database', {}, [cache])).toEqual(missing);
    expect(partsOfUpstashRedis('upstash_redis__delete_database', {}, [cache])).toEqual(missing);
  });

  test('refuses a database the mission does not hold, an ambiguous or missing one, a malformed ref', () => {
    expect(
      partsOfUpstashRedis('upstash_redis__get', { databaseId: 'db-other', key: 'k' }, [cache]),
    ).toEqual({
      declined: "'db-other' is not a known database",
      unknown: { type: 'database', ref: 'db-other' },
    });
    expect(partsOfUpstashRedis('upstash_redis__get', { key: 'k' }, [cache, queue])).toEqual({
      declined: 'databaseId: argument missing; name one with databaseId. ' + PICK_HINT,
    });
    expect(partsOfUpstashRedis('upstash_redis__get', { key: 'k' }, [foreign])).toEqual({
      declined: `databaseId: argument missing; name one with databaseId. ${PICK_HINT}`,
    });
    expect(
      partsOfUpstashRedis('upstash_redis__get', { databaseId: 'db abc', key: 'k' }, [cache]),
    ).toEqual({
      declined: "'db abc' is not a known database",
      unknown: { type: 'database', ref: 'db abc' },
    });
    expect(
      partsOfUpstashRedis('upstash_redis__get', { databaseId: 'db\nabc', key: 'k' }, [cache]),
    ).toEqual({ declined: 'databaseId: malformed database ref' });
    expect(
      partsOfUpstashRedis('upstash_redis__get', { database_id: 42, key: 'k' }, [cache]),
    ).toEqual({ declined: 'databaseId: malformed database ref' });
  });

  test('databaseId takes a database of the mission by its exact name : the part names its id', () => {
    expect(
      partsAt('upstash_redis__get', { databaseId: 'app-queue', key: 'k' }, [cache, queue]),
    ).toEqual(R('db-def-456'));
    expect(
      partsAt('upstash_redis__get_database', { database_id: 'app-cache' }, [cache, queue]),
    ).toEqual(['db-abc-123:upstash-redis.read-database-metadata']);
    // Exact : no case folding, no trimming, no prefix.
    for (const near of ['App-Cache', ' app-cache', 'app-cache ', 'app']) {
      const out = partsOfUpstashRedis('upstash_redis__get', { databaseId: near, key: 'k' }, [
        cache,
      ]);
      expect('declined' in out, near).toBe(true);
    }
    // A name outside the mission, or another service's resource name, is refused.
    expect(
      'declined' in
        partsOfUpstashRedis('upstash_redis__get', { databaseId: 'acme/app', key: 'k' }, [
          cache,
          foreign,
        ]),
    ).toBe(true);
  });

  test('a name two mission databases share is declined naming their ids, one outside the mission changes nothing; each id still names its own', () => {
    // P923: a name resolves among the databases the mission reaches (`reached`) alone.
    const twin: Resource = { ...queue, displayName: 'app-cache' };
    const call = { databaseId: 'app-cache', key: 'k' };
    expect(partsOfUpstashRedis('upstash_redis__get', call, [cache, twin])).toEqual({
      declined: `databaseId: 'app-cache' is the name of several databases of this mission (${[cache.ref, twin.ref].sort().join(', ')}); name one with databaseId by its ref.`,
    });
    expect(
      partsAt('upstash_redis__get', call, [cache, twin], { fields: {}, reached: [cache.ref] }),
    ).toEqual(R(cache.ref));
    // The id still names each of them.
    expect(
      partsAt('upstash_redis__get', { databaseId: 'db-def-456', key: 'k' }, [cache, twin]),
    ).toEqual(R('db-def-456'));
  });

  test('a refusal names no database: the resources parts() reads may lie outside the mission', () => {
    const many: Resource[] = Array.from({ length: 12 }, (_, i) => ({
      service: 'upstash-redis',
      ref: `db-${i}`,
      displayName: `cache-${i}`,
    }));
    const out = partsOfUpstashRedis('upstash_redis__get', { key: 'k' }, many);
    expect(out).toEqual({
      declined: `databaseId: argument missing; name one with databaseId. ${PICK_HINT}`,
    });
    expect(JSON.stringify(out)).not.toMatch(/cache-|db-\d/);
  });

  test('account-level tools need no database but still refuse a foreign databaseId', () => {
    expect(partsAt('upstash_redis__list_databases', {}, [account])).toEqual([
      'ops@acme.com:upstash-redis.read-database-list',
    ]);
    expect(
      partsAt('upstash_redis__create_database', { name: 'n', region: 'r' }, [
        account,
        cache,
        queue,
      ]),
    ).toEqual(['ops@acme.com:upstash-redis.create-database']);
    expect(
      partsOfUpstashRedis('upstash_redis__list_databases', { databaseId: 'db-other' }, [cache]),
    ).toEqual({
      declined: "'db-other' is not a known database",
      unknown: { type: 'database', ref: 'db-other' },
    });
  });

  test('unknown tool is refused before any database resolution', () => {
    expect(partsOfUpstashRedis('upstash_redis__flushall', {}, [])).toEqual({
      declined: "unknown upstash-redis tool 'upstash_redis__flushall'.",
    });
  });

  test('execute is routed on the command : read, write, delete, flush, unknown ; empty command is the catch-all', () => {
    const run = (command: unknown) =>
      partsAt('upstash_redis__execute', named('upstash_redis__execute', { command }, [cache]), [
        cache,
      ]);
    const on = (...actions: string[]) => actions.map((a) => `db-abc-123:upstash-redis.${a}`);
    const arbitrary = on('write-data', 'execute-arbitrary');
    expect(run(['hgetall', 'h'])).toEqual(R('db-abc-123'));
    expect(run(['INCR', 'k'])).toEqual(on('write-data'));
    expect(run(['DEL', 'k'])).toEqual(on('write-data', 'delete-data'));
    expect(run(['flushall'])).toEqual(on('write-data', 'flush-database'));
    expect(run(['CONFIG', 'SET', 'x', 'y'])).toEqual(arbitrary);
    expect(run([])).toEqual(arbitrary);
    expect(run('GET k')).toEqual(arbitrary);
  });

  test('a key adds nothing to the parts, whatever its characters (colons, braces, dots) ; multi-key DEL too', () => {
    const write = ['db-abc-123:upstash-redis.write-data'];
    const del = ['db-abc-123:upstash-redis.write-data', 'db-abc-123:upstash-redis.delete-data'];
    for (const key of ['session:1', 'user:{1}', 'k']) {
      expect(
        partsAt('upstash_redis__set', named('upstash_redis__set', { key, value: 'v' }, [cache]), [
          cache,
        ]),
        key,
      ).toEqual(write);
    }
    for (const keys of [['a', 'b'], ['user/1.json']]) {
      expect(
        partsAt('upstash_redis__del', named('upstash_redis__del', { keys }, [cache]), [cache]),
        keys.join(),
      ).toEqual(del);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Credential
// ─────────────────────────────────────────────────────────────────────────────

describe('upstash-redis credential spec', () => {
  test('api-key with a non-secret email and a secret Management API key ; no refresh', () => {
    expect(upstashRedisCredential.kind).toBe('api-key');
    const email = upstashRedisCredential.fields.find((f) => f.name === 'email')!;
    const key = upstashRedisCredential.fields.find((f) => f.name === 'api_key')!;
    expect(email.secret).toBe(false);
    expect(key.secret).toBe(true);
    expect(new RegExp(email.pattern!).test('ops@acme.com')).toBe(true);
    expect(new RegExp(email.pattern!).test('not an email')).toBe(false);
    expect('refresh' in upstashRedisPlugin).toBe(false);
  });

  test('upstashAuth narrows the secret and refuses the wrong kind or a missing field', () => {
    expect(upstashAuth(credential)).toEqual({ email: 'ops@acme.com', apiKey: 'upstash_key_123' });
    expect(basicAuthHeader(upstashAuth(credential))).toBe(EXPECTED_BASIC);
    expect(() =>
      upstashAuth({
        kind: 'oauth2',
        accessToken: 'x',
        refreshToken: null,
        expiresAt: null,
        scopes: [],
        metadata: {},
      }),
    ).toThrow(CredentialKindMismatch);
    expect(() =>
      upstashAuth({ kind: 'api-key', fields: { email: 'ops@acme.com' }, metadata: {} }),
    ).toThrow(/api_key/);
    expect(() => upstashAuth({ kind: 'api-key', fields: { api_key: 'k' }, metadata: {} })).toThrow(
      /email/,
    );
    expect(() =>
      upstashAuth({ kind: 'api-key', fields: { email: 'nope', api_key: 'k' }, metadata: {} }),
    ).toThrow(/email/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// execute
// ─────────────────────────────────────────────────────────────────────────────

describe('executeUpstashRedis with mockFetch', () => {
  /** `execute`, the call naming the first database given when it names none (`named`). */
  const run = (c: ExecuteContext, tool: string, args: Record<string, unknown>) =>
    upstashRedisPlugin.execute(c, tool, named(tool, args, c.resources));

  test("management tool : Basic auth, GET /redis/databases, the mission's databases alone, REST tokens redacted", async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${UPSTASH_MANAGEMENT_API}/redis/databases`,
        body: [
          {
            database_id: 'db-abc-123',
            database_name: 'app-cache',
            rest_token: 'secret',
            password: 'pw',
          },
          { database_id: 'db-outside', database_name: 'billing-prod', rest_token: 'other' },
          { database_name: 'no-id' },
        ],
      },
    ]);
    const result = await run(ctx(fetch), 'upstash_redis__list_databases', {});
    expect(result.isError).toBeUndefined();
    expect(fetch.calls[0]!.headers.authorization).toBe(EXPECTED_BASIC);
    const text = (result.content[0] as { text: string }).text;
    expect(JSON.parse(text)).toEqual({
      databases: [{ database_id: 'db-abc-123', database_name: 'app-cache' }],
      note: LIST_DATABASES_NOTE,
    });
    expect(text).not.toContain('secret');
    expect(text).not.toContain('db-outside');
    expect(text).not.toContain('billing-prod');
  });

  test('list_databases : an answer that is not a list is an upstream protocol failure', async () => {
    const fetch = mockFetch([{ url: /\/redis\/databases$/, body: { databases: [] } }]);
    await expect(run(ctx(fetch), 'upstash_redis__list_databases', {})).rejects.toBeInstanceOf(
      UpstreamProtocolError,
    );
  });

  test('data tool : reads the REST endpoint and token from the Management API, then POSTs the command with the Bearer', async () => {
    const fetch = mockFetch([
      databaseRoute,
      { method: 'POST', url: REST_URL, body: { result: 'hello' } },
    ]);
    const result = await run(ctx(fetch), 'upstash_redis__get', {
      key: 'mykey',
    });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({ result: 'hello' });
    expect(fetch.calls).toHaveLength(2);
    expect(fetch.calls[0]!.url).toBe(DATABASE_URL);
    expect(fetch.calls[1]!.headers.authorization).toBe('Bearer AXxxRestToken');
    expect(fetch.calls[1]!.json).toEqual(['GET', 'mykey']);
  });

  test('set builds the SET command with TTL and conditional flags', async () => {
    const fetch = mockFetch([
      databaseRoute,
      { method: 'POST', url: REST_URL, body: { result: 'OK' } },
    ]);
    await run(ctx(fetch), 'upstash_redis__set', {
      databaseId: 'db-abc-123',
      key: 'session:1',
      value: 'data',
      ex: 3600,
      nx: true,
    });
    expect(fetch.calls[1]!.json).toEqual(['SET', 'session:1', 'data', 'EX', '3600', 'NX']);
  });

  test('refuses a database the mission does not hold, and a call naming none, before any network call', async () => {
    const fetch = mockFetch([]);
    const foreignDb = await run(ctx(fetch), 'upstash_redis__get', {
      databaseId: 'db-other',
      key: 'k',
    });
    expect(foreignDb.isError).toBe(true);
    expect((foreignDb.content[0] as { text: string }).text).toMatch(/db-other/);

    const ambiguous = await upstashRedisPlugin.execute(ctx(fetch, [cache]), 'upstash_redis__get', {
      key: 'k',
    });
    expect(ambiguous.isError).toBe(true);
    expect((ambiguous.content[0] as { text: string }).text).toMatch(
      /argument missing; name one with databaseId/,
    );
    expect(fetch.calls).toHaveLength(0);
  });

  test('a database named by its name : execute sends its id, the one the part names', async () => {
    const fetch = mockFetch([
      databaseRoute,
      { method: 'POST', url: REST_URL, body: { result: 'v' } },
    ]);
    const args = { databaseId: 'app-cache', key: 'k' };
    expect(partsOfUpstashRedis('upstash_redis__get', args, [cache, queue])).toMatchObject({
      parts: [{ resource: 'db-abc-123' }, { resource: 'db-abc-123' }],
    });
    const result = await run(ctx(fetch, [cache, queue]), 'upstash_redis__get', args);
    expect(result.isError).toBeUndefined();
    expect(fetch.calls.map((c) => c.url)).toEqual([DATABASE_URL, REST_URL]);
    expect(fetch.calls[1]!.json).toEqual(['GET', 'k']);

    const stats = mockFetch([
      { method: 'GET', url: `${UPSTASH_MANAGEMENT_API}/redis/stats/db-def-456`, body: {} },
    ]);
    await run(ctx(stats, [cache, queue]), 'upstash_redis__get_database_stats', {
      databaseId: 'app-queue',
    });
    expect(stats.calls.map((c) => c.url)).toEqual([
      `${UPSTASH_MANAGEMENT_API}/redis/stats/db-def-456`,
    ]);
  });

  test('401 / 403 become UpstreamAuthError on both surfaces', async () => {
    const mgmt = mockFetch([{ url: /\/redis\/databases$/, status: 401, body: 'Unauthorized' }]);
    await expect(run(ctx(mgmt), 'upstash_redis__list_databases', {})).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 401,
    });

    const data = mockFetch([
      databaseRoute,
      { method: 'POST', url: REST_URL, status: 403, body: {} },
    ]);
    await expect(run(ctx(data), 'upstash_redis__get', { key: 'k' })).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 403,
    });
  });

  test('a service failure is thrown with its status, on both surfaces (never an isError result)', async () => {
    const http = mockFetch([{ url: /\/redis\/stats\//, status: 500, body: 'boom' }]);
    await expect(
      run(ctx(http), 'upstash_redis__get_database_stats', {
        databaseId: 'db-abc-123',
      }),
    ).rejects.toMatchObject({ name: 'UpstreamHttpError', status: 500 });

    const data = mockFetch([
      databaseRoute,
      { method: 'POST', url: REST_URL, status: 429, body: 'slow down' },
    ]);
    await expect(run(ctx(data), 'upstash_redis__get', { key: 'k' })).rejects.toMatchObject({
      name: 'UpstreamHttpError',
      status: 429,
    });
  });

  test('a network failure is thrown as it is, not turned into a result', async () => {
    const down = mockFetch([
      {
        url: /\/redis\/databases$/,
        respond: () => {
          throw new TypeError('fetch failed');
        },
      },
    ]);
    await expect(run(ctx(down), 'upstash_redis__list_databases', {})).rejects.toBeInstanceOf(
      TypeError,
    );
  });

  test('malformed arguments come back as isError results, before any network call', async () => {
    const none = mockFetch([]);
    const r2 = await run(ctx(none), 'upstash_redis__del', { keys: [] });
    expect(r2.isError).toBe(true);
    expect((r2.content[0] as { text: string }).text).toMatch(/keys/);
    expect(none.calls).toHaveLength(0);
  });

  test('redactDatabases strips the credential fields from objects and lists', () => {
    expect(
      redactDatabases({ a: 1, rest_token: 't', read_only_rest_token: 'r', password: 'p' }),
    ).toEqual({ a: 1 });
    expect(redactDatabases([{ rest_token: 't' }, 'OK'])).toEqual([{}, 'OK']);
    expect(redactDatabases('OK')).toBe('OK');
    // A credential-like field Upstash may add later is stripped by its name.
    expect(redactDatabases({ a: 1, admin_token: 'x', backup_secret: 'y', api_key: 'z' })).toEqual({
      a: 1,
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// discoverResources
// ─────────────────────────────────────────────────────────────────────────────

describe('discoverUpstashRedisResources with mockFetch', () => {
  test('the account first, then one resource per database under it, metadata without any token', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${UPSTASH_MANAGEMENT_API}/redis/databases`,
        body: [
          {
            database_id: 'db-abc-123',
            database_name: 'app-cache',
            database_type: 'Pay as You Go',
            region: 'eu-west-1',
            endpoint: 'eu1-app-cache.upstash.io',
            state: 'active',
            tls: true,
            rest_token: 'secret',
          },
          {
            database_id: 'db-def-456',
            database_name: 'app-queue',
            region: 'global',
            primary_region: 'us-east-1',
            read_regions: ['eu-west-1'],
          },
          { database_name: 'no-id' },
        ],
      },
    ]);
    const outcome = await upstashRedisPlugin.discoverResources(ctx(fetch));
    expect(Array.isArray(outcome)).toBe(true);
    const { resources } = discoveredList(outcome);
    expect(resources.map((r) => r.ref)).toEqual(['ops@acme.com', 'db-abc-123', 'db-def-456']);
    expect(resources[0]).toEqual({
      service: 'upstash-redis',
      ref: 'ops@acme.com',
      type: 'account',
      displayName: 'ops@acme.com',
    });
    expect(resources[1]).toEqual({
      service: 'upstash-redis',
      ref: 'db-abc-123',
      type: 'database',
      parent: 'ops@acme.com',
      displayName: 'app-cache',
      metadata: {
        region: 'eu-west-1',
        endpoint: 'eu1-app-cache.upstash.io',
        state: 'active',
        database_type: 'Pay as You Go',
        tls: true,
      },
    });
    expect(resources[2]!.metadata).toEqual({
      region: 'global',
      primary_region: 'us-east-1',
      read_regions: ['eu-west-1'],
    });
    expect(JSON.stringify(resources)).not.toContain('secret');
    expect(fetch.calls[0]!.headers.authorization).toBe(EXPECTED_BASIC);
  });

  test('caps the list at MAX_DISCOVERED_DATABASES, flags it truncated and warns through the logger', async () => {
    const many = Array.from({ length: MAX_DISCOVERED_DATABASES + 1 }, (_, i) => ({
      database_id: `db-${i}`,
      database_name: `db ${i}`,
    }));
    const fetch = mockFetch([{ method: 'GET', url: /\/redis\/databases$/, body: many }]);
    const warn = vi.fn();
    const logger: PluginLogger = { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() };
    const outcome = await upstashRedisPlugin.discoverResources(ctx(fetch, [], logger));
    expect(outcome).toMatchObject({ truncated: true });
    const { resources } = discoveredList(outcome);
    // The account, then the capped databases.
    expect(resources).toHaveLength(MAX_DISCOVERED_DATABASES + 1);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/truncated/), {
      total: MAX_DISCOVERED_DATABASES + 1,
      cap: MAX_DISCOVERED_DATABASES,
    });
  });

  test('an answer that is not a list is an upstream protocol failure, not an empty account', async () => {
    const fetch = mockFetch([{ url: /\/redis\/databases$/, body: { databases: [] } }]);
    const attempt = upstashRedisPlugin.discoverResources(ctx(fetch));
    await expect(attempt).rejects.toBeInstanceOf(UpstreamProtocolError);
    await expect(attempt).rejects.toThrow(
      'Upstash Management API GET /redis/databases: unexpected answer',
    );
  });

  test('a metadata value of another type than Upstash documents is left out', async () => {
    const fetch = mockFetch([
      {
        url: /\/redis\/databases$/,
        body: [{ database_id: 'db-1', database_name: 7, region: { r: 1 }, state: 'active' }],
      },
    ]);
    expect(
      discoveredList(await upstashRedisPlugin.discoverResources(ctx(fetch))).resources.slice(1),
    ).toEqual([
      {
        service: 'upstash-redis',
        ref: 'db-1',
        type: 'database',
        parent: 'ops@acme.com',
        displayName: 'db-1',
        metadata: { state: 'active' },
      },
    ]);
  });

  test('a rejected key surfaces as UpstreamAuthError', async () => {
    const fetch = mockFetch([
      { url: /\/redis\/databases$/, status: 403, body: { error: 'forbidden' } },
    ]);
    await expect(upstashRedisPlugin.discoverResources(ctx(fetch))).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 403,
    });
  });
});
