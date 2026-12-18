/**
 * The demo data and use cases of the `upstash-redis` plugin (SDK 6, `definePluginDemo`): what
 * the test kit replays to size the default limits (risk model §4.6; the rule of the margin is
 * in the handbook). Invented: no real person, company or database.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, DATABASE_TYPE, TOOL } from './identity.ts';

const ACCOUNT = 'maya@northwind.example';
const CACHE = '0b5e8d3a-1c2f-4e6a-9d7b-3f2a1c0e9b11';
const SESSIONS = '7d1c4b9e-5a3f-4c2d-8e6b-2a9f0c1d4e22';
const PREVIEW = '3e9a2c7d-6b1f-4a5e-9c8d-1b0f2e3a4c33';

const onCache = (tool: string, args: Readonly<Record<string, unknown>> = {}) => ({
  tool,
  args: { databaseId: CACHE, ...args },
});

export const upstashRedisDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT, name: ACCOUNT },
    { type: DATABASE_TYPE, ref: CACHE, name: 'shop-cache-staging', parent: ACCOUNT },
    { type: DATABASE_TYPE, ref: SESSIONS, name: 'shop-sessions-prod', parent: ACCOUNT },
    { type: DATABASE_TYPE, ref: PREVIEW, name: 'shop-cache-preview', parent: ACCOUNT },
  ],
  useCases: [
    {
      id: 'survey-the-databases',
      title: 'See the databases of the mission, the details and the usage of one',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listDatabases, args: {} },
        onCache(TOOL.getDatabase),
        onCache(TOOL.getDatabaseStats),
      ],
    },
    {
      id: 'debug-a-cache-entry',
      title: 'Find the keys behind a bug and read their values and time to live',
      runsPerBusyDay: 20,
      calls: [
        onCache(TOOL.scan, { cursor: 0, match: 'product:*' }),
        onCache(TOOL.get, { key: 'product:4211' }),
        onCache(TOOL.ttl, { key: 'product:4211' }),
        onCache(TOOL.hgetall, { key: 'cart:9731' }),
        { tool: TOOL.get, args: { databaseId: SESSIONS, key: 'session:9731' } },
      ],
    },
    {
      id: 'seed-test-data',
      title: 'Put the data a test needs in the staging cache',
      runsPerBusyDay: 4,
      calls: [
        onCache(TOOL.set, { key: 'feature:checkout-v2', value: 'on' }),
        onCache(TOOL.set, { key: 'product:4211', value: '{"price":1290}' }),
        onCache(TOOL.hset, { key: 'cart:9731', fields: { '4211': '2' } }),
        onCache(TOOL.lpush, { key: 'queue:emails', values: ['order-5520'] }),
        onCache(TOOL.sadd, { key: 'testers', members: ['9731'] }),
        onCache(TOOL.lrange, { key: 'queue:emails', start: 0, stop: -1 }),
        onCache(TOOL.smembers, { key: 'testers' }),
      ],
    },
    {
      id: 'invalidate-the-cache',
      title: 'Drop stale entries after a deploy and cache a value for a while',
      runsPerBusyDay: 10,
      calls: [
        onCache(TOOL.del, { keys: ['product:4211', 'product:4212'] }),
        onCache(TOOL.set, { key: 'banner:today', value: 'sale', ex: 3600 }),
      ],
    },
    {
      id: 'run-a-command',
      title: 'Run a command the tools do not offer: a count, a script',
      runsPerBusyDay: 3,
      calls: [
        onCache(TOOL.dbsize),
        onCache(TOOL.execute, { command: ['ZCARD', 'leaderboard'] }),
        onCache(TOOL.execute, {
          command: ['EVAL', 'return redis.call("INCR", KEYS[1])', '1', 'counter'],
        }),
      ],
    },
    {
      id: 'reset-staging',
      title: 'Empty the staging cache before a load test',
      runsPerBusyDay: 1,
      calls: [onCache(TOOL.execute, { command: ['FLUSHDB'] })],
    },
    {
      id: 'open-a-preview',
      title: 'Create a database for a preview environment and give it its final name',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.createDatabase, args: { name: 'shop-cache-pr-418', region: 'eu-west-1' } },
        {
          tool: TOOL.renameDatabase,
          args: { databaseId: PREVIEW, name: 'shop-cache-preview' },
        },
      ],
    },
    {
      id: 'close-a-preview',
      title: 'Delete the database of a preview environment once merged',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.deleteDatabase, args: { databaseId: PREVIEW } }],
    },
  ],
});

export default upstashRedisDemo;
