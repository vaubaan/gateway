/**
 * How the `upstash-redis` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/upstash-redis.md.
 *
 * Pure: no IO, no credential. The database is resolved by `resolveDatabase`, the reading
 * `execute` sends from; a Redis command's class by the command table of `call.ts`.
 *
 *   list_databases                  upstash-redis.read-database-list   on the account
 *   create_database                 upstash-redis.create-database      on the account, creates
 *                                                                      the database it names
 *   get_database                    read-database-metadata             on the database
 *   get_database_stats              read-database-metadata + read-stats
 *   rename_database                 modify-database
 *   delete_database                 delete-database
 *   a read (get, keys, scan, …)     read-database-metadata + read-data
 *   a write (set, hset, lpush, sadd) write-data
 *   a deletion (del, expire, set with a time to live)  write-data + delete-data
 *   execute                         per class of each command: a read, a write or a deletion
 *                                   as above, a flush write-data + flush-database, any other
 *                                   command write-data + execute-arbitrary
 *
 * The layers are the 5.x ones, kept on purpose: under 5.x a deletion also needed the right to
 * write, and a key read the right to read the database's details; one action alone would
 * widen a label through the port.
 */

import {
  declinedOf,
  ROOT_UNKNOWN,
  rootResourceOf,
  type Part,
  type PartsAccount,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { classesOfExecute, resolveDatabase, type RedisCommandClass } from './call.ts';
import { ACCOUNT_TYPE, DATABASE_TYPE, SERVICE_ID, TOOL } from './identity.ts';
import { upstashRedisResourceTypes } from './resource-types.ts';
import { ACCOUNT_TOOL_NAMES, DATA_TOOL_NAMES, MANAGEMENT_TOOL_NAMES } from './tools.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readDatabaseList: a('read-database-list'),
  readDatabaseMetadata: a('read-database-metadata'),
  readData: a('read-data'),
  writeData: a('write-data'),
  deleteData: a('delete-data'),
  flushDatabase: a('flush-database'),
  executeArbitrary: a('execute-arbitrary'),
  createDatabase: a('create-database'),
  deleteDatabase: a('delete-database'),
  modifyDatabase: a('modify-database'),
  readStats: a('read-stats'),
} as const;

/** The actions of a Redis command class, in order (the 5.x layers). */
const CLASS_ACTIONS: Readonly<Record<RedisCommandClass, readonly string[]>> = {
  read: [ACTION.readDatabaseMetadata, ACTION.readData],
  write: [ACTION.writeData],
  delete: [ACTION.writeData, ACTION.deleteData],
  flush: [ACTION.writeData, ACTION.flushDatabase],
  arbitrary: [ACTION.writeData, ACTION.executeArbitrary],
  admin: [ACTION.writeData, ACTION.executeArbitrary],
};

const DATA_READS: ReadonlySet<string> = new Set([
  TOOL.get,
  TOOL.keys,
  TOOL.scan,
  TOOL.ttl,
  TOOL.hgetall,
  TOOL.lrange,
  TOOL.smembers,
  TOOL.dbsize,
]);
const DATA_WRITES: ReadonlySet<string> = new Set([TOOL.set, TOOL.hset, TOOL.lpush, TOOL.sadd]);

/** The command classes of a call on its database. */
function classesOf(tool: string, args: Readonly<Record<string, unknown>>): RedisCommandClass[] {
  if (DATA_READS.has(tool)) return ['read'];
  if (tool === TOOL.set && (args.ex !== undefined || args.px !== undefined)) return ['delete'];
  if (DATA_WRITES.has(tool)) return ['write'];
  if (tool === TOOL.del || tool === TOOL.expire) return ['delete'];
  return [...classesOfExecute(args.command)];
}

/** The actions of a call on its database, in order, each once. */
function databaseActions(tool: string, args: Readonly<Record<string, unknown>>): string[] {
  switch (tool) {
    case TOOL.getDatabase:
      return [ACTION.readDatabaseMetadata];
    case TOOL.getDatabaseStats:
      return [ACTION.readDatabaseMetadata, ACTION.readStats];
    case TOOL.renameDatabase:
      return [ACTION.modifyDatabase];
    case TOOL.deleteDatabase:
      return [ACTION.deleteDatabase];
  }
  return [...new Set(classesOf(tool, args).flatMap((cls) => CLASS_ACTIONS[cls]))];
}

export function partsOfUpstashRedis(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
): PartsOutcome {
  if (!MANAGEMENT_TOOL_NAMES.has(tool) && !DATA_TOOL_NAMES.has(tool)) {
    return { declined: `unknown upstash-redis tool '${tool}'.` };
  }
  // Account tools accept a databaseId too (it is then checked, not used).
  const database = resolveDatabase(args, resources, !ACCOUNT_TOOL_NAMES.has(tool), account);
  if ('denied' in database) return declinedOf(database);
  if (ACCOUNT_TOOL_NAMES.has(tool)) {
    const root = rootResourceOf(resources, upstashRedisResourceTypes);
    if (!root) return { declined: ROOT_UNKNOWN };
    if (tool === TOOL.listDatabases) {
      return {
        parts: [{ type: ACCOUNT_TYPE, resource: root.ref, action: ACTION.readDatabaseList }],
      };
    }
    const parts: Part[] = [
      { type: ACCOUNT_TYPE, resource: root.ref, action: ACTION.createDatabase },
    ];
    const name = typeof args.name === 'string' ? args.name.trim() : '';
    return name === ''
      ? { parts }
      : { parts, creates: { type: DATABASE_TYPE, parent: root.ref, name } };
  }
  const ref = database.ref;
  if (ref === null) return { declined: `Upstash Redis tool '${tool}' requires a databaseId.` };
  return {
    parts: databaseActions(tool, args).map((action) => ({
      type: DATABASE_TYPE,
      resource: ref,
      action,
    })),
  };
}

const DATA_ACTIONS = [
  ACTION.readDatabaseMetadata,
  ACTION.readData,
  ACTION.writeData,
  ACTION.deleteData,
  ACTION.flushDatabase,
  ACTION.executeArbitrary,
];

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const upstashRedisToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listDatabases]: [ACTION.readDatabaseList],
  [TOOL.createDatabase]: [ACTION.createDatabase],
  [TOOL.getDatabase]: [ACTION.readDatabaseMetadata],
  [TOOL.getDatabaseStats]: [ACTION.readDatabaseMetadata, ACTION.readStats],
  [TOOL.renameDatabase]: [ACTION.modifyDatabase],
  [TOOL.deleteDatabase]: [ACTION.deleteDatabase],
  ...Object.fromEntries([...DATA_READS].map((tool) => [tool, CLASS_ACTIONS.read])),
  [TOOL.set]: [ACTION.writeData, ACTION.deleteData],
  [TOOL.hset]: CLASS_ACTIONS.write,
  [TOOL.lpush]: CLASS_ACTIONS.write,
  [TOOL.sadd]: CLASS_ACTIONS.write,
  [TOOL.del]: CLASS_ACTIONS.delete,
  [TOOL.expire]: CLASS_ACTIONS.delete,
  [TOOL.execute]: DATA_ACTIONS,
};
