/**
 * The `upstash-redis` plugin in SDK 6 (ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): the account as the root, its
 * databases under it; the use cases replayed on the demo data under the default limits. A
 * wrong split is a security hole (risk model §7): the cases below are the ones a review asks
 * for.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesNameNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';
import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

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
const onCache = (...names: string[]) => names.map((action) => `database:${CACHE}:${action}`);

describe('upstash-redis in SDK 6', () => {
  it('keeps its porting table: only the catch-all falls', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), upstashRedisPlugin),
    ).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(upstashRedisPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(upstashRedisPlugin)).not.toThrow();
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
});
