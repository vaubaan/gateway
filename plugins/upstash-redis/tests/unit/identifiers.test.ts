/**
 * Identifier positions of the `upstash-redis` plugin :
 *
 *   - the database ref (`databaseId` / `database_id`, or the mission's single
 *     database) is a segment of the Management API path : one grammar
 *     (`pathIdent`), one resolution (`resolveDatabase`), shared by `parts`
 *     and `execute` ;
 *   - Redis keys, patterns, values and the words of an `execute` command
 *     travel in the JSON body of a POST to the database's REST endpoint :
 *     they never reach a URL, so any string is a key. A key never reaches the
 *     parts : they name the database, whatever the key.
 *
 * The cases are the ones that turn an identifier into something else : dot
 * segments (`encodeURIComponent` leaves them and URL parsers collapse them),
 * separators, percent-escapes, query and fragment delimiters, control
 * characters, an overlong value. A refused value reaches no request.
 */
import { describe, expect, test } from 'vitest';

import {
  givenName,
  pathIdent,
  type ExecuteContext,
  type Part,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch, executeContextOf } from '@vaubaan/plugin-sdk/testing';

import { classesOfExecute, resolveDatabase } from '../../src/call.ts';
import { buildCommand } from '../../src/execute.ts';
import underTest, { upstashRedisPlugin, UPSTASH_MANAGEMENT_API } from '../../src/index.ts';
import { ACTION } from '../../src/parts.ts';
import { named } from './named.ts';

const HOSTILE: readonly string[] = [
  '..',
  '.',
  'a/../b',
  'a/b',
  '%2e%2e',
  '%2f',
  '..%2f',
  'x'.repeat(5000),
  'db\nx',
  'db?x=1#y',
  'db\\x',
  'db 1',
  'a.b',
  '*',
  'db１',
];

const DATABASE_ID = '96ad0856-03b1-4ee7-9666-e81abd0349e1';
const REST_URL = 'https://us1-app-cache.upstash.io';

const database: Resource = {
  service: 'upstash-redis',
  ref: DATABASE_ID,
  displayName: 'app-cache',
};

/** An Upstash that answers anything : a refusal shows as "no call", not as a mock error. */
function permissiveFetch(): MockFetch {
  return mockFetch([
    {
      url: () => true,
      body: { database_id: DATABASE_ID, rest_url: REST_URL, rest_token: 'tok', result: 'OK' },
    },
  ]);
}

function ctx(fetch: MockFetch, resources: readonly Resource[] = [database]): ExecuteContext {
  return executeContextOf(underTest, {
    credential: {
      kind: 'api-key',
      fields: { email: 'ops@acme.com', api_key: 'upstash_key_123' },
      metadata: {},
    },
    fetch,
    resources,
  });
}

/** `execute`, the call naming the first database given when it names none (`named`). */
const run = (c: ExecuteContext, tool: string, args: Record<string, unknown>) =>
  upstashRedisPlugin.execute(c, tool, named(tool, args, c.resources));

/** The plugin's split, as the host calls it, the call naming the first database given when it names none (`named`). */
function partsOf(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [database],
): PartsOutcome {
  return underTest.parts(tool, named(tool, args, resources), resources);
}

/** The parts of a call on the case's database, one per action : a part never names a key. */
function onDatabase(...actions: readonly string[]): { parts: Part[] } {
  return { parts: actions.map((action) => ({ type: 'database', resource: DATABASE_ID, action })) };
}

/**
 * Tools that run on a database, with arguments that make the call well-formed and the actions
 * their parts carry.
 */
const DATABASE_TOOLS: ReadonlyArray<
  readonly [string, Record<string, unknown>, actions: readonly string[]]
> = [
  ['upstash_redis__get_database', {}, [ACTION.readDatabaseMetadata]],
  ['upstash_redis__delete_database', {}, [ACTION.deleteDatabase]],
  ['upstash_redis__rename_database', { name: 'new-name' }, [ACTION.modifyDatabase]],
  ['upstash_redis__get_database_stats', {}, [ACTION.readDatabaseMetadata, ACTION.readStats]],
  ['upstash_redis__get', { key: 'k' }, [ACTION.readDatabaseMetadata, ACTION.readData]],
  ['upstash_redis__set', { key: 'k', value: 'v' }, [ACTION.writeData]],
  ['upstash_redis__del', { keys: ['k'] }, [ACTION.writeData, ACTION.deleteData]],
  [
    'upstash_redis__execute',
    { command: ['GET', 'k'] },
    [ACTION.readDatabaseMetadata, ACTION.readData],
  ],
];

/** `execute` declines with `reason` (an `isError` result) and sends nothing. */
async function expectExecuteRefused(
  tool: string,
  args: Record<string, unknown>,
  reason: string,
  resources: readonly Resource[],
  label: string,
): Promise<void> {
  const fetch = permissiveFetch();
  const result = await run(ctx(fetch, resources), tool, args);
  expect(result.isError, label).toBe(true);
  expect((result.content[0] as { text: string }).text, label).toContain(reason);
  expect(fetch.calls, label).toHaveLength(0);
}

/**
 * The split declines with `reason` (and the `unknown` resource, when given) ; execute declines
 * with it (an `isError` result) and sends nothing.
 */
async function expectDeclined(
  tool: string,
  args: Record<string, unknown>,
  reason: string,
  resources: readonly Resource[] = [database],
  unknown?: { type: string; ref: string },
): Promise<void> {
  const label = `${tool} ${JSON.stringify(args).slice(0, 80)}`;
  expect(partsOf(tool, args, resources), label).toEqual(
    unknown === undefined ? { declined: reason } : { declined: reason, unknown },
  );
  await expectExecuteRefused(tool, args, reason, resources, label);
}

/**
 * How the split refuses a hostile databaseId: as a value no database bears when it could be a
 * name (printable, `givenName`; P923), as malformed otherwise.
 */
function refusalOf(id: string): { reason: string; unknown?: { type: string; ref: string } } {
  return givenName(id) === null
    ? { reason: 'databaseId: malformed database ref' }
    : { reason: `'${id}' is not a known database`, unknown: { type: 'database', ref: id } };
}

describe('the grammar of a database ref', () => {
  test('pathIdent accepts the ids Upstash issues and refuses anything else', () => {
    for (const id of [DATABASE_ID, 'db-abc-123', 'a'.repeat(64)]) expect(pathIdent(id)).toBe(id);
    for (const value of [...HOSTILE, '', 'a'.repeat(65), '~', 42, null, undefined, [DATABASE_ID]]) {
      expect(pathIdent(value)).toBeNull();
    }
  });

  test('resolveDatabase never returns a ref that is not one path segment', () => {
    for (const ref of HOSTILE) {
      const poisoned: Resource = { ...database, ref };
      for (const args of [{ databaseId: ref }, { database_id: ref }]) {
        expect(resolveDatabase(args, [poisoned], true)).toEqual({
          denied: 'databaseId: malformed database ref',
        });
      }
    }
  });
});

describe('the database — a segment of the Management API path', () => {
  for (const [tool, rest, actions] of DATABASE_TOOLS) {
    test(`${tool} : a hostile databaseId is refused by the split and reaches no request`, async () => {
      for (const id of [...HOSTILE, '']) {
        const { reason, unknown } = refusalOf(id);
        await expectDeclined(tool, { ...rest, databaseId: id }, reason, [database], unknown);
        await expectDeclined(tool, { ...rest, database_id: id }, reason, [database], unknown);
      }
    });

    test(`${tool} : a hostile ref is refused even when the mission database carries it`, async () => {
      for (const ref of ['..', '.', 'a/../b', `${DATABASE_ID}/..`, '%2e%2e', 'a.b']) {
        const poisoned: Resource = { ...database, ref };
        await expectDeclined(
          tool,
          { ...rest, databaseId: ref },
          'databaseId: malformed database ref',
          [poisoned],
        );
      }
    });

    test(`${tool} : a well-formed database outside the mission is refused by both`, async () => {
      await expectDeclined(
        tool,
        { ...rest, databaseId: 'db-other' },
        "'db-other' is not a known database",
        [database],
        { type: 'database', ref: 'db-other' },
      );
    });

    test(`${tool} : every Management API request names the database the parts name`, async () => {
      // The parts name the database, and `resolveDatabase`, the reading the split and execute
      // share, gives its id, the segment of the Management API path sent.
      const args = { ...rest, databaseId: DATABASE_ID };
      expect(partsOf(tool, args)).toEqual(onDatabase(...actions));
      expect(resolveDatabase(args, [database], true)).toEqual({ ref: DATABASE_ID });
      const fetch = permissiveFetch();
      const result = await run(ctx(fetch), tool, args);
      expect(result.isError).toBeUndefined();
      const management = fetch.calls.filter((c) => c.url.startsWith(UPSTASH_MANAGEMENT_API));
      expect(management).toHaveLength(1);
      expect(management[0]!.url).toMatch(
        new RegExp(
          `^${UPSTASH_MANAGEMENT_API}/redis/(database|rename|stats)/${DATABASE_ID}(\\?credentials=hide)?$`,
        ),
      );
      // What a URL parser resolves is what was written : nothing is collapsed.
      expect(new URL(management[0]!.url).href).toBe(management[0]!.url);
    });
  }

  test('`databaseId` wins over `database_id`, for the split and execute alike', async () => {
    const other: Resource = { ...database, ref: 'db-other' };
    const args = { databaseId: DATABASE_ID, database_id: 'db-other' };
    expect(partsOf('upstash_redis__get_database', args, [database, other])).toEqual(
      onDatabase(ACTION.readDatabaseMetadata),
    );
    expect(resolveDatabase(args, [database, other], true)).toEqual({ ref: DATABASE_ID });
    const fetch = permissiveFetch();
    await upstashRedisPlugin.execute(
      ctx(fetch, [database, other]),
      'upstash_redis__get_database',
      args,
    );
    expect(fetch.calls.map((c) => c.url)).toEqual([
      `${UPSTASH_MANAGEMENT_API}/redis/database/${DATABASE_ID}?credentials=hide`,
    ]);
  });

  test('account-level tools refuse a hostile databaseId too, without a request', async () => {
    for (const tool of ['upstash_redis__list_databases', 'upstash_redis__create_database']) {
      for (const id of HOSTILE) {
        const { reason, unknown } = refusalOf(id);
        await expectDeclined(
          tool,
          { name: 'n', region: 'r', databaseId: id },
          reason,
          [database],
          unknown,
        );
      }
    }
  });
});

describe('Redis keys and command words — the JSON body, never a URL', () => {
  const KEYS: readonly string[] = [...HOSTILE, 'session:123', 'k?x=1#y', '/', '?', '#'];

  test('any string is a key : it is sent as one element of the command array', async () => {
    for (const key of KEYS) {
      const fetch = permissiveFetch();
      const result = await run(ctx(fetch), 'upstash_redis__get', { key });
      expect(result.isError).toBeUndefined();
      expect(fetch.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        `GET ${UPSTASH_MANAGEMENT_API}/redis/database/${DATABASE_ID}`,
        `POST ${REST_URL}`,
      ]);
      expect(fetch.calls[1]!.json).toEqual(['GET', key]);
    }
  });

  test('every word of a command is sent in the body, verb included, exactly as split', async () => {
    for (const key of KEYS) {
      for (const command of [
        ['SET', key, key],
        ['del', key],
        ['MGET', key, '..', '/'],
      ]) {
        const fetch = permissiveFetch();
        await run(ctx(fetch), 'upstash_redis__execute', { command });
        expect(fetch.calls[1]!.url).toBe(REST_URL);
        expect(fetch.calls[1]!.json).toEqual(command);
      }
    }
  });

  test('a verb that is not a command name is the catch-all, and is sent as given', async () => {
    for (const verb of [
      ' FLUSHALL',
      'FLUSHALL\n',
      'FLUSH\u0000ALL',
      'ＦＬＵＳＨＡＬＬ',
      '../FLUSHALL',
      'GET?x=1#y',
    ]) {
      expect(partsOf('upstash_redis__execute', { command: [verb] })).toEqual(
        onDatabase(ACTION.writeData, ACTION.executeArbitrary),
      );
      expect(classesOfExecute([verb])).toEqual(['arbitrary']);
      const fetch = permissiveFetch();
      await run(ctx(fetch), 'upstash_redis__execute', { command: [verb] });
      expect(fetch.calls[1]!.url).toBe(REST_URL);
      expect(fetch.calls[1]!.json).toEqual([verb]);
    }
  });

  test('the case of a verb changes neither its class nor what is sent', async () => {
    for (const verb of ['flushall', 'FlushAll', 'FLUSHALL']) {
      expect(partsOf('upstash_redis__execute', { command: [verb] })).toEqual(
        onDatabase(ACTION.writeData, ACTION.flushDatabase),
      );
      expect(classesOfExecute([verb])).toEqual(['flush']);
      const fetch = permissiveFetch();
      await run(ctx(fetch), 'upstash_redis__execute', { command: [verb] });
      expect(fetch.calls[1]!.json).toEqual([verb]);
    }
  });

  test('a key never reaches the parts : every key splits on the database, and is sent as given', () => {
    // The 5.x slice embedded a slice-safe key and globbed any other; on SDK 6 no part names a
    // key, so every key, slice-safe or not, is decided on the whole database (the old glob).
    for (const key of [
      'user_42',
      'session:123',
      'a b',
      'k\nx',
      'k?x=1#y',
      '%2e%2e',
      '*',
      'x'.repeat(5000),
      '',
    ]) {
      expect(partsOf('upstash_redis__get', { key }), key.slice(0, 20)).toEqual(
        onDatabase(ACTION.readDatabaseMetadata, ACTION.readData),
      );
      expect(buildCommand('upstash_redis__get', { key }), key.slice(0, 20)).toEqual(['GET', key]);
    }
  });

  test('keys and scan read the whole key space : a stray `key` argument names nothing', async () => {
    const read = onDatabase(ACTION.readDatabaseMetadata, ACTION.readData);
    expect(partsOf('upstash_redis__keys', { pattern: '*', key: 'harmless' })).toEqual(read);
    expect(partsOf('upstash_redis__scan', { cursor: 0, key: 'harmless' })).toEqual(read);
    expect(buildCommand('upstash_redis__scan', { cursor: 0, key: 'harmless' })).toEqual([
      'SCAN',
      '0',
    ]);
    const fetch = permissiveFetch();
    await run(ctx(fetch), 'upstash_redis__keys', {
      pattern: '*',
      key: 'harmless',
    });
    expect(fetch.calls[1]!.json).toEqual(['KEYS', '*']);
  });
});
