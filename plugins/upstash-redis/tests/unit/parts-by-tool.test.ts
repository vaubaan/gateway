/**
 * Security suite of the Upstash Redis split, `partsOfUpstashRedis(tool, args, resources)`
 * ("a classification error is a security hole"), on the inputs of the 5.x classifier suite.
 *
 * Each test pins down :
 *   - the actions of a given (tool, args) call, on its database or on the account,
 *   - the execute tool's smart routing (read / write / destructive / unknown),
 *   - resource enforcement (denial for a databaseId outside the mission).
 *
 * The 5.x slices also carried the key as an ident (`key-space[mykey]`), for the audit only: no
 * rule read it, and parts name the database alone.
 */
import { describe, expect, test } from 'vitest';
import { type Resource } from '@vaubaan/plugin-sdk';

import { ACTION, partsOfUpstashRedis } from '../../src/parts.ts';

const root: Resource = {
  service: 'upstash-redis',
  ref: 'ops@example.com',
  type: 'account',
  displayName: 'ops@example.com',
};
const database: Resource = {
  service: 'upstash-redis',
  ref: 'db-abc-123',
  type: 'database',
  parent: 'ops@example.com',
  displayName: 'db-abc-123',
};

/** The actions of a call, each as `type:action`. */
function split(tool: string, args: Record<string, unknown> = {}) {
  const result = partsOfUpstashRedis(tool, args, [root, database]);
  if ('declined' in result) {
    throw new Error(`unexpected denial: ${result.declined}`);
  }
  return result.parts.map((p) => `${p.type}:${p.action}`);
}

const ON_DB = (...actions: string[]) => actions.map((a) => `database:${a}`);
const READ = ON_DB(ACTION.readDatabaseMetadata, ACTION.readData);
const WRITE = ON_DB(ACTION.writeData);
const DELETE = ON_DB(ACTION.writeData, ACTION.deleteData);

describe('partsOfUpstashRedis — management reads', () => {
  test('list_databases -> read-database-list on the account', () => {
    expect(split('upstash_redis__list_databases')).toEqual(['account:' + ACTION.readDatabaseList]);
  });

  test('get_database -> read-database-metadata', () => {
    expect(split('upstash_redis__get_database', { databaseId: 'db-abc-123' })).toEqual(
      ON_DB(ACTION.readDatabaseMetadata),
    );
  });

  test('get_database_stats -> read-database-metadata + read-stats', () => {
    expect(split('upstash_redis__get_database_stats', { databaseId: 'db-abc-123' })).toEqual(
      ON_DB(ACTION.readDatabaseMetadata, ACTION.readStats),
    );
  });
});

describe('partsOfUpstashRedis — management writes', () => {
  test('create_database -> create-database on the account', () => {
    expect(split('upstash_redis__create_database', { name: 'test', region: 'us-east-1' })).toEqual([
      'account:' + ACTION.createDatabase,
    ]);
  });

  test('delete_database -> delete-database', () => {
    expect(split('upstash_redis__delete_database', { databaseId: 'db-abc-123' })).toEqual(
      ON_DB(ACTION.deleteDatabase),
    );
  });

  test('rename_database -> modify-database', () => {
    expect(
      split('upstash_redis__rename_database', { databaseId: 'db-abc-123', name: 'new' }),
    ).toEqual(ON_DB(ACTION.modifyDatabase));
  });
});

describe('partsOfUpstashRedis — data reads', () => {
  test('get -> read-database-metadata + read-data', () => {
    expect(split('upstash_redis__get', { databaseId: 'db-abc-123', key: 'mykey' })).toEqual(READ);
  });

  test('keys -> read-database-metadata + read-data', () => {
    expect(split('upstash_redis__keys', { databaseId: 'db-abc-123', pattern: 'user:*' })).toEqual(
      READ,
    );
  });

  test('scan -> read-database-metadata + read-data', () => {
    expect(split('upstash_redis__scan', { databaseId: 'db-abc-123', cursor: 0 })).toEqual(READ);
  });

  test('ttl -> read-database-metadata + read-data', () => {
    expect(split('upstash_redis__ttl', { databaseId: 'db-abc-123', key: 'mykey' })).toEqual(READ);
  });

  test('hgetall -> read-database-metadata + read-data', () => {
    expect(split('upstash_redis__hgetall', { databaseId: 'db-abc-123', key: 'myhash' })).toEqual(
      READ,
    );
  });

  test('lrange -> read-database-metadata + read-data', () => {
    expect(
      split('upstash_redis__lrange', {
        databaseId: 'db-abc-123',
        key: 'mylist',
        start: 0,
        stop: -1,
      }),
    ).toEqual(READ);
  });

  test('smembers -> read-database-metadata + read-data', () => {
    expect(split('upstash_redis__smembers', { databaseId: 'db-abc-123', key: 'myset' })).toEqual(
      READ,
    );
  });

  test('dbsize -> read-database-metadata + read-data', () => {
    expect(split('upstash_redis__dbsize', { databaseId: 'db-abc-123' })).toEqual(READ);
  });

  test('data read without explicit databaseId is refused, even with one database given', () => {
    expect(partsOfUpstashRedis('upstash_redis__get', { key: 'mykey' }, [root, database])).toEqual({
      declined:
        'databaseId: argument missing; name one with databaseId. upstash_redis__list_databases lists the ones you can name.',
    });
  });
});

describe('partsOfUpstashRedis — data writes', () => {
  test('set -> write-data', () => {
    expect(
      split('upstash_redis__set', { databaseId: 'db-abc-123', key: 'mykey', value: 'v' }),
    ).toEqual(WRITE);
  });

  test('hset -> write-data', () => {
    expect(
      split('upstash_redis__hset', {
        databaseId: 'db-abc-123',
        key: 'myhash',
        fields: { f: 'v' },
      }),
    ).toEqual(WRITE);
  });

  test('lpush -> write-data', () => {
    expect(
      split('upstash_redis__lpush', {
        databaseId: 'db-abc-123',
        key: 'mylist',
        values: ['a'],
      }),
    ).toEqual(WRITE);
  });

  test('sadd -> write-data', () => {
    expect(
      split('upstash_redis__sadd', {
        databaseId: 'db-abc-123',
        key: 'myset',
        members: ['x'],
      }),
    ).toEqual(WRITE);
  });

  test('expire -> write-data + delete-data : a time to live removes the key', () => {
    expect(
      split('upstash_redis__expire', {
        databaseId: 'db-abc-123',
        key: 'mykey',
        seconds: 60,
      }),
    ).toEqual(DELETE);
  });

  test('set with a TTL -> write-data + delete-data', () => {
    expect(
      split('upstash_redis__set', {
        databaseId: 'db-abc-123',
        key: 'mykey',
        value: 'v',
        ex: 60,
      }),
    ).toEqual(DELETE);
  });

  test('del -> write-data + delete-data', () => {
    expect(split('upstash_redis__del', { databaseId: 'db-abc-123', keys: ['k1'] })).toEqual(DELETE);
  });

  test('del with multiple keys -> write-data + delete-data', () => {
    expect(split('upstash_redis__del', { databaseId: 'db-abc-123', keys: ['k1', 'k2'] })).toEqual(
      DELETE,
    );
  });
});

describe('partsOfUpstashRedis — execute smart routing', () => {
  test('execute with known read (GET) -> read-database-metadata + read-data', () => {
    expect(
      split('upstash_redis__execute', { databaseId: 'db-abc-123', command: ['GET', 'k'] }),
    ).toEqual(READ);
  });

  test('execute with known write (SET) -> write-data', () => {
    expect(
      split('upstash_redis__execute', {
        databaseId: 'db-abc-123',
        command: ['SET', 'k', 'v'],
      }),
    ).toEqual(WRITE);
  });

  test('execute with FLUSHDB -> write-data + flush-database', () => {
    expect(
      split('upstash_redis__execute', { databaseId: 'db-abc-123', command: ['FLUSHDB'] }),
    ).toEqual(ON_DB(ACTION.writeData, ACTION.flushDatabase));
  });

  test('execute with FLUSHALL -> write-data + flush-database', () => {
    expect(
      split('upstash_redis__execute', { databaseId: 'db-abc-123', command: ['FLUSHALL'] }),
    ).toEqual(ON_DB(ACTION.writeData, ACTION.flushDatabase));
  });

  test('execute with unknown command -> write-data + execute-arbitrary', () => {
    expect(
      split('upstash_redis__execute', {
        databaseId: 'db-abc-123',
        command: ['CUSTOM_CMD', 'arg'],
      }),
    ).toEqual(ON_DB(ACTION.writeData, ACTION.executeArbitrary));
  });

  test('execute is case-insensitive on command verb -> read-database-metadata + read-data', () => {
    expect(
      split('upstash_redis__execute', { databaseId: 'db-abc-123', command: ['get', 'k'] }),
    ).toEqual(READ);
  });
});

describe('partsOfUpstashRedis — denials', () => {
  test('unknown tool', () => {
    const result = partsOfUpstashRedis('upstash_redis__bogus', {}, [root, database]);
    expect(result).toEqual({ declined: "unknown upstash-redis tool 'upstash_redis__bogus'." });
  });

  test('databaseId outside the mission resources', () => {
    const result = partsOfUpstashRedis(
      'upstash_redis__get_database',
      { databaseId: 'db-unbound' },
      [root, database],
    );
    expect(result).toEqual({
      declined: "'db-unbound' is not a known database",
      unknown: { type: 'database', ref: 'db-unbound' },
    });
  });
});

// From policy.test.ts (5.x) "write-data alone cannot make a key go away": the defect was that
// `EXPIRE k 1` deleted any key for a mission that could only write. Each such call needs
// delete-data besides write-data; a value that stays needs write-data alone.
describe('partsOfUpstashRedis — whatever makes a key go away needs delete-data', () => {
  const run = (command: unknown): [string, Record<string, unknown>] => [
    'upstash_redis__execute',
    { databaseId: 'db-abc-123', command },
  ];
  const on = (tool: string, args: Record<string, unknown>): [string, Record<string, unknown>] => [
    tool,
    { databaseId: 'db-abc-123', ...args },
  ];

  test('a time to live, a move or a TTL option is a deletion, by either tool', () => {
    const disguised: [string, Record<string, unknown>][] = [
      run(['EXPIRE', 'k', '1']),
      run(['PEXPIRE', 'k', '1']),
      run(['SET', 'k', 'v', 'EX', '1']),
      run(['SETEX', 'k', '1', 'v']),
      run(['RENAME', 'k', 'trash']),
      run(['LMOVE', 'l', 'trash', 'LEFT', 'RIGHT']),
      run(['SMOVE', 's', 'trash', 'm']),
      run(['RPOPLPUSH', 'l', 'trash']),
      run([
        ['SET', 'k', 'v'],
        ['EXPIRE', 'k', '1'],
      ]),
      on('upstash_redis__expire', { key: 'k', seconds: 1 }),
      on('upstash_redis__set', { key: 'k', value: 'v', ex: 1 }),
      on('upstash_redis__set', { key: 'k', value: 'v', px: 1 }),
    ];
    for (const [tool, args] of disguised) {
      expect(split(tool, args), JSON.stringify(args)).toEqual(DELETE);
    }
  });

  test('a value that stays needs write-data alone', () => {
    for (const [tool, args] of [
      run(['SET', 'k', 'v']),
      run(['SET', 'k', 'v', 'KEEPTTL']),
      run(['INCR', 'n']),
      run(['PERSIST', 'k']),
      on('upstash_redis__set', { key: 'k', value: 'v' }),
    ]) {
      expect(split(tool, args), JSON.stringify(args)).toEqual(WRITE);
    }
  });
});
