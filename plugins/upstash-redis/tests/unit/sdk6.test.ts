/**
 * The `upstash-redis` plugin in SDK 6 (ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): the account as the root, its
 * databases under it; the use cases replayed on the demo data under the default limits. A
 * wrong split is a security hole (risk model §7): the cases below are the ones a review asks
 * for.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';
import { ROOT_UNKNOWN, type PartsOutcome, type Resource } from '@vaubaan/plugin-sdk';

import upstashRedisDemo from '../../src/demo.ts';
import { TOOL } from '../../src/identity.ts';
import upstashRedisPlugin, { ACTION, partsOfUpstashRedis } from '../../src/index.ts';

const resources = demoResources(upstashRedisPlugin, upstashRedisDemo);
const ACCOUNT = 'maya@northwind.example';
const CACHE = '0b5e8d3a-1c2f-4e6a-9d7b-3f2a1c0e9b11';
const actions = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfUpstashRedis(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts.map((part) => `${part.type}:${part.resource}:${part.action}`);
};
/** What execute answers on `on`, with a fetch that fails the test on any request. */
const executeRefusal = async (
  tool: string,
  args: Record<string, unknown>,
  on: readonly Resource[] = resources,
) => {
  const fetch = mockFetch([]);
  const ctx = executeContextOf(upstashRedisPlugin, {
    credential: {
      kind: 'api-key',
      fields: { email: 'ops@example.com', api_key: 'upstash_key_123' },
      metadata: {},
    },
    fetch,
    resources: on,
  });
  const result = await upstashRedisPlugin.execute(ctx, tool, args);
  expect(fetch.calls).toHaveLength(0);
  expect(result.isError).toBe(true);
  return (result.content[0] as { text: string }).text;
};
const onCache = (...names: string[]) => names.map((action) => `database:${CACHE}:${action}`);

describe('upstash-redis in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(upstashRedisPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(upstashRedisPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(upstashRedisPlugin)).not.toThrow();
  });

  it('gives each resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(upstashRedisPlugin, upstashRedisDemo)).not.toThrow();
  });

  it('replays its use cases on its demo data, reaching every action, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(upstashRedisPlugin, upstashRedisDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('lists and creates databases on the account, naming the one it creates', () => {
    expect(actions(TOOL.listDatabases, {})).toEqual([
      `account:${ACCOUNT}:${ACTION.readDatabaseList}`,
    ]);
    expect(partsOfUpstashRedis(TOOL.createDatabase, { name: ' api-prod ' }, resources)).toEqual({
      parts: [{ type: 'account', resource: ACCOUNT, action: ACTION.createDatabase }],
      creates: { type: 'database', parent: ACCOUNT, name: 'api-prod' },
    });
    const withoutRoot = resources.filter((r) => r.type !== 'account');
    expect(partsOfUpstashRedis(TOOL.listDatabases, {}, withoutRoot)).toEqual({
      declined: ROOT_UNKNOWN,
    });
  });

  it('never takes the account for a database', () => {
    expect(
      partsOfUpstashRedis(TOOL.get, { databaseId: ACCOUNT, key: 'k' }, resources),
    ).toHaveProperty('declined');
  });

  it('keeps the layered splits of 5.x: a deletion is also a write, a key read a metadata read', () => {
    const db = { databaseId: CACHE };
    expect(actions(TOOL.get, { ...db, key: 'k' })).toEqual(
      onCache(ACTION.readDatabaseMetadata, ACTION.readData),
    );
    expect(actions(TOOL.set, { ...db, key: 'k', value: 'v' })).toEqual(onCache(ACTION.writeData));
    expect(actions(TOOL.set, { ...db, key: 'k', value: 'v', ex: 60 })).toEqual(
      onCache(ACTION.writeData, ACTION.deleteData),
    );
    expect(actions(TOOL.execute, { ...db, command: ['FLUSHALL'] })).toEqual(
      onCache(ACTION.writeData, ACTION.flushDatabase),
    );
  });

  it('a pipeline is every class of its commands, each action once', () => {
    expect(
      actions(TOOL.execute, {
        databaseId: CACHE,
        command: [
          ['MULTI'],
          ['GET', 'a'],
          ['SET', 'a', 'b'],
          ['DEL', 'c'],
          ['EVAL', 'x', '0'],
          ['EXEC'],
        ],
      }),
    ).toEqual(
      onCache(
        ACTION.readDatabaseMetadata,
        ACTION.readData,
        ACTION.writeData,
        ACTION.deleteData,
        ACTION.executeArbitrary,
      ),
    );
  });

  // P923 (threat model A51): a name resolves among the databases the mission reaches alone.
  describe('a database named by its name', () => {
    const cache = resources.find((r) => r.ref === CACHE)!;
    const reaching = { fields: {}, reached: resources.map((r) => r.ref) };
    const onCacheParts = {
      parts: [ACTION.readDatabaseMetadata, ACTION.readData].map((action) => ({
        type: 'database',
        resource: CACHE,
        action,
      })),
    };
    /** Databases of the account outside the mission bearing `name`. */
    const twins = (name: string, count: number): Resource[] =>
      Array.from({ length: count }, (_, i) => ({
        ...cache,
        ref: `7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4${i}`,
        displayName: name,
      }));

    it("splits a name the mission's database bears on it, whatever the account holds outside under that name", () => {
      for (const count of [0, 1, 2]) {
        const account = [...resources, ...twins(cache.displayName, count)];
        expect(
          partsOfUpstashRedis(
            TOOL.get,
            { databaseId: cache.displayName, key: 'k' },
            account,
            reaching,
          ),
          `${count} outside`,
        ).toEqual(onCacheParts);
      }
    });

    // Y (2026-12-25): the one database outside bearing the name is split onto, which the
    // gateway refuses as a value no database bears; none or several outside: that decline.
    it('declines a name no mission database bears as a value no database bears, or splits onto the one database outside that bears it', () => {
      for (const name of ['elsewhere', 'my cache']) {
        const call = (account: Resource[]) =>
          partsOfUpstashRedis(TOOL.get, { databaseId: name, key: 'k' }, account, reaching);
        const unknown = {
          declined: `'${name}' is not a known database`,
          unknown: { type: 'database', ref: name },
        };
        expect(call(resources), name).toEqual(unknown);
        expect(call([...resources, ...twins(name, 2)]), name).toEqual(unknown);
        const [outside] = twins(name, 1);
        expect(call([...resources, outside!]), name).toEqual({
          parts: [ACTION.readDatabaseMetadata, ACTION.readData].map((action) => ({
            type: 'database',
            resource: outside!.ref,
            action,
          })),
        });
      }
      expect(
        partsOfUpstashRedis(TOOL.get, { databaseId: 'x\ny', key: 'k' }, resources, reaching),
      ).toEqual({ declined: 'databaseId: malformed database ref' });
    });

    it('declines a name two mission databases share naming their ids alone, in parts and in execute; each splits by its id', async () => {
      const twin: Resource = { ...cache, ref: '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f' };
      const mission = [...resources, twin];
      const account = [...mission, ...twins(cache.displayName, 1)];
      const ids = [CACHE, twin.ref].sort().join(', ');
      const text = `databaseId: '${cache.displayName}' is the name of several databases of this mission (${ids}); name one with databaseId by its ref.`;
      const call = { databaseId: cache.displayName, key: 'k' };
      expect(
        partsOfUpstashRedis(TOOL.get, call, account, {
          fields: {},
          reached: mission.map((r) => r.ref),
        }),
      ).toEqual({ declined: text });
      expect(await executeRefusal(TOOL.get, call, mission)).toBe(text);
      for (const ref of [CACHE, twin.ref]) {
        expect(partsOfUpstashRedis(TOOL.get, { databaseId: ref, key: 'k' }, mission)).toEqual({
          parts: [ACTION.readDatabaseMetadata, ACTION.readData].map((action) => ({
            type: 'database',
            resource: ref,
            action,
          })),
        });
      }
    });
  });

  it('gives every call that can make a key go away a delete-data part, so write-data alone never runs it', () => {
    const db = { databaseId: CACHE };
    const run = (command: unknown): [string, Record<string, unknown>] => [
      TOOL.execute,
      { ...db, command },
    ];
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
      [TOOL.expire, { ...db, key: 'k', seconds: 1 }],
      [TOOL.set, { ...db, key: 'k', value: 'v', ex: 1 }],
      [TOOL.set, { ...db, key: 'k', value: 'v', px: 1 }],
    ];
    for (const [tool, args] of disguised) {
      expect(actions(tool, args), JSON.stringify(args)).toEqual(
        onCache(ACTION.writeData, ACTION.deleteData),
      );
    }
    // What write-data alone still does: values that stay.
    for (const [tool, args] of [
      run(['SET', 'k', 'v']),
      run(['SET', 'k', 'v', 'KEEPTTL']),
      run(['INCR', 'n']),
      run(['PERSIST', 'k']),
      [TOOL.set, { ...db, key: 'k', value: 'v' }],
    ] as [string, Record<string, unknown>][]) {
      expect(actions(tool, args), JSON.stringify(args)).toEqual(onCache(ACTION.writeData));
    }
  });
});

// SDK `unknownResource`: `value` is the agent's value as given. A database named by its name
// splits as named by its id, and a decline cites the name, never the id it resolved to (the
// defect Supabase's branch tools had, Lot 7, 2026-12-23): over every sample naming a database,
// with each database of the account in its place.
describe('upstash-redis in SDK 6: a database named by its name', () => {
  /** The outcome by id, as the same call by name reads: the name wherever the id was cited. */
  const citingName = (outcome: PartsOutcome, ref: string, name: string): PartsOutcome =>
    !('declined' in outcome)
      ? outcome
      : {
          declined: outcome.declined.split(`'${ref}'`).join(`'${name}'`),
          ...(outcome.unknown === undefined
            ? {}
            : {
                unknown:
                  outcome.unknown.ref === ref ? { ...outcome.unknown, ref: name } : outcome.unknown,
              }),
        };

  it('splits and declines as by its id, a decline citing the name given, never the id', () => {
    let calls = 0;
    for (const [tool, samples] of Object.entries(upstashRedisPlugin.examples ?? {})) {
      for (const sample of samples) {
        const on = sample.resources ?? [];
        const named = on.filter((r) => r.type === 'database' && r.displayName !== r.ref);
        if (!named.some((r) => r.ref === sample.args.databaseId)) continue;
        for (const { ref, displayName: name } of named) {
          const byRef = partsOfUpstashRedis(tool, { ...sample.args, databaseId: ref }, on);
          const byName = partsOfUpstashRedis(tool, { ...sample.args, databaseId: name }, on);
          expect(byName, `${tool} by '${name}'`).toEqual(citingName(byRef, ref, name));
          calls += 1;
        }
      }
    }
    expect(calls).toBeGreaterThan(0);
  });
});
