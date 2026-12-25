/**
 * Arguments of the `upstash-redis` service: the Redis command table (`redisCommandOf`,
 * `redisCommandClass`, `classesOfExecute`) and the database resolution (`resolveDatabase`),
 * that `parts` and `execute` share.
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7 ; docs/spec/vaubaan-gateway.md §10
 *            ("a classification error is a security hole").
 * Handbook : docs/handbook/services/upstash-redis.md.
 *
 * Pure : no IO, no credential, no `Date`. The database ref goes through `pathIdent` (one path
 * segment), whether it comes from its id or from its name, and `execute` resolves it with the
 * same `resolveDatabase`.
 *
 * Conventions :
 *   - the database ref comes from `databaseId` (or `database_id`), the id or the exact name of
 *     a resource given, and the part names its id ; absent, a data tool is refused, even when
 *     one database alone is given ;
 *   - two account-level tools need no database (`list_databases`, `create_database`) but still
 *     refuse a foreign `databaseId` ; `list_databases` answers the mission's databases alone
 *     (`execute`) ; both sit on the root, the Upstash account ;
 *   - a key never reaches a URL : the command travels as a JSON array in the body, and no part
 *     names a key ;
 *   - `execute` is routed on the Redis command it carries (the command table below) : every
 *     command belongs to exactly one class — read, write, delete, flush, arbitrary execution,
 *     administration — and the same command costs the same actions whichever tool carries it
 *     (a DEL through `execute` costs what the `del` tool costs) ;
 *   - **whatever makes data go away is a deletion**, at once or later : a key given a time to
 *     live (EXPIRE, SETEX, SET … EX) is removed when it elapses, and a move (RENAME, LMOVE,
 *     SMOVE…) takes a key or an element out of its source. All are the `delete` class, which
 *     `parts` gives as `write-data` AND `delete-data` : a mission that may write alone cannot
 *     delete by setting a one-second TTL ;
 *   - a command the plugin cannot read (unknown verb, empty or non-string verb, an argument
 *     that is neither a string nor a finite number, a `command` that is not an array) is the
 *     `arbitrary` class, the catch-all — never a narrower class ;
 *   - a `command` made of commands (a pipeline, a MULTI / EXEC body) is read command by
 *     command and costs the union of their classes.
 */

import {
  givenName,
  isList,
  resourceByName,
  unknownResource,
  type Denial,
  type PartsAccount,
  type Resource,
  pathIdent,
} from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, DATABASE_TYPE, SERVICE_ID, TOOL } from './identity.ts';

// ─────────────────────────────────────────────────────────────────────────────
// The command table
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What a Redis command does to a database, least severe first. `arbitrary`
 * and `admin` both cost the catch-all action (`execute-arbitrary`) ; they are
 * kept apart so the table says why a verb is there.
 */
export type RedisCommandClass = 'read' | 'write' | 'delete' | 'flush' | 'arbitrary' | 'admin';

/** Severity order of the classes ; also the order of the actions of a pipeline. */
const CLASS_ORDER: readonly RedisCommandClass[] = [
  'read',
  'write',
  'delete',
  'flush',
  'arbitrary',
  'admin',
];

/** Commands that change nothing (matched case-insensitively). */
export const KNOWN_READS: ReadonlySet<string> = new Set([
  // strings and keys
  'GET',
  'MGET',
  'STRLEN',
  'GETRANGE',
  'SUBSTR',
  'LCS',
  'EXISTS',
  'TYPE',
  'TTL',
  'PTTL',
  'EXPIRETIME',
  'PEXPIRETIME',
  'KEYS',
  'SCAN',
  'RANDOMKEY',
  'DBSIZE',
  'DUMP',
  'OBJECT',
  // hashes
  'HGET',
  'HMGET',
  'HGETALL',
  'HKEYS',
  'HVALS',
  'HLEN',
  'HEXISTS',
  'HSTRLEN',
  'HSCAN',
  'HRANDFIELD',
  'HTTL',
  'HPTTL',
  'HEXPIRETIME',
  'HPEXPIRETIME',
  // lists
  'LRANGE',
  'LLEN',
  'LINDEX',
  'LPOS',
  // sets
  'SMEMBERS',
  'SISMEMBER',
  'SMISMEMBER',
  'SCARD',
  'SRANDMEMBER',
  'SSCAN',
  'SDIFF',
  'SINTER',
  'SUNION',
  'SINTERCARD',
  // sorted sets
  'ZRANGE',
  'ZRANGEBYSCORE',
  'ZRANGEBYLEX',
  'ZREVRANGE',
  'ZREVRANGEBYSCORE',
  'ZREVRANGEBYLEX',
  'ZSCORE',
  'ZMSCORE',
  'ZRANK',
  'ZREVRANK',
  'ZCARD',
  'ZCOUNT',
  'ZLEXCOUNT',
  'ZSCAN',
  'ZRANDMEMBER',
  'ZDIFF',
  'ZINTER',
  'ZUNION',
  'ZINTERCARD',
  // bitmaps, HyperLogLog, geo
  'GETBIT',
  'BITCOUNT',
  'BITPOS',
  'BITFIELD_RO',
  'PFCOUNT',
  'GEOPOS',
  'GEODIST',
  'GEOHASH',
  'GEOSEARCH',
  'GEORADIUS_RO',
  'GEORADIUSBYMEMBER_RO',
  // streams
  'XRANGE',
  'XREVRANGE',
  'XLEN',
  'XREAD',
  'XPENDING',
  'XINFO',
  // JSON
  'JSON.GET',
  'JSON.MGET',
  'JSON.TYPE',
  'JSON.STRLEN',
  'JSON.ARRLEN',
  'JSON.OBJLEN',
  'JSON.OBJKEYS',
  'JSON.ARRINDEX',
  'JSON.RESP',
  // misc
  'SORT_RO',
  'INFO',
  'PING',
  'ECHO',
  'TIME',
]);

/**
 * Commands that create, overwrite or modify a value and remove nothing. An
 * overwrite destroys the previous value : that is what `write-data` accepts.
 * Some of them turn into a deletion on some arguments — see `ESCALATIONS`.
 * No command here sets a time to live or moves data out of a key : those are
 * deletions (`KNOWN_DELETES`).
 */
export const KNOWN_WRITES: ReadonlySet<string> = new Set([
  // strings and keys
  'SET',
  'SETNX',
  'MSET',
  'MSETNX',
  'GETSET',
  'APPEND',
  'SETRANGE',
  'INCR',
  'DECR',
  'INCRBY',
  'DECRBY',
  'INCRBYFLOAT',
  'PERSIST',
  'COPY',
  'TOUCH',
  // hashes
  'HSET',
  'HSETNX',
  'HMSET',
  'HINCRBY',
  'HINCRBYFLOAT',
  'HPERSIST',
  // lists
  'LPUSH',
  'RPUSH',
  'LPUSHX',
  'RPUSHX',
  'LSET',
  'LINSERT',
  // sets and sorted sets
  'SADD',
  'ZADD',
  'ZINCRBY',
  // bitmaps, HyperLogLog, geo
  'SETBIT',
  'BITFIELD',
  'PFADD',
  'PFMERGE',
  'GEOADD',
  'GEORADIUS',
  'GEORADIUSBYMEMBER',
  // streams
  'XADD',
  // JSON
  'JSON.SET',
  'JSON.MSET',
  'JSON.NUMINCRBY',
  'JSON.NUMMULTBY',
  'JSON.STRAPPEND',
  'JSON.ARRAPPEND',
  'JSON.ARRINSERT',
  'JSON.TOGGLE',
  // misc
  'SORT',
]);

/**
 * Commands that remove a key, a field, a member or an entry, at once or
 * later — the `delete` marker of the dedicated `del` tool. Listed here as well :
 *   - **every expiry**, relative (`EXPIRE`, `PEXPIRE`, `HEXPIRE`, `HPEXPIRE`,
 *     `SETEX`, `PSETEX`) or absolute (`EXPIREAT`, `PEXPIREAT`, `HEXPIREAT`,
 *     `HPEXPIREAT`, `GETEX`) : the key or the field is gone when the time
 *     elapses, and a time of one second is a deletion in all but name ;
 *   - **the moves** (`RENAME`, `RENAMENX`, `LMOVE`, `RPOPLPUSH`, `BLMOVE`,
 *     `BRPOPLPUSH`, `SMOVE`) : the source key, or the element taken from it,
 *     is no longer where it was ;
 *   - the `*STORE` family and `BITOP` : an empty result deletes the
 *     destination key.
 */
export const KNOWN_DELETES: ReadonlySet<string> = new Set([
  // keys
  'DEL',
  'UNLINK',
  'GETDEL',
  'GETEX',
  'EXPIRE',
  'PEXPIRE',
  'EXPIREAT',
  'PEXPIREAT',
  'SETEX',
  'PSETEX',
  'RENAME',
  'RENAMENX',
  // hashes
  'HDEL',
  'HGETDEL',
  'HEXPIRE',
  'HPEXPIRE',
  'HEXPIREAT',
  'HPEXPIREAT',
  // lists
  'LMOVE',
  'RPOPLPUSH',
  'BLMOVE',
  'BRPOPLPUSH',
  'LPOP',
  'RPOP',
  'LREM',
  'LTRIM',
  'BLPOP',
  'BRPOP',
  'LMPOP',
  'BLMPOP',
  // sets
  'SMOVE',
  'SREM',
  'SPOP',
  'SDIFFSTORE',
  'SINTERSTORE',
  'SUNIONSTORE',
  // sorted sets
  'ZREM',
  'ZREMRANGEBYRANK',
  'ZREMRANGEBYSCORE',
  'ZREMRANGEBYLEX',
  'ZPOPMIN',
  'ZPOPMAX',
  'BZPOPMIN',
  'BZPOPMAX',
  'ZMPOP',
  'BZMPOP',
  'ZRANGESTORE',
  'ZDIFFSTORE',
  'ZINTERSTORE',
  'ZUNIONSTORE',
  // bitmaps, geo
  'BITOP',
  'GEOSEARCHSTORE',
  // streams
  'XDEL',
  'XTRIM',
  // JSON
  'JSON.DEL',
  'JSON.FORGET',
  'JSON.CLEAR',
  'JSON.ARRPOP',
  'JSON.ARRTRIM',
  'JSON.MERGE',
]);

/** Commands that wipe the whole key space — the `flush` marker. */
export const KNOWN_DESTRUCTIVE: ReadonlySet<string> = new Set(['FLUSHDB', 'FLUSHALL']);

/**
 * Transaction control. Alone, such a verb says nothing of what it commits
 * or queues, so it is arbitrary execution ; inside a body it adds nothing
 * to the commands it wraps, which are read one by one.
 */
export const TRANSACTION_CONTROL: ReadonlySet<string> = new Set([
  'MULTI',
  'EXEC',
  'DISCARD',
  'WATCH',
  'UNWATCH',
]);

/**
 * Commands that run code or a sequence the plugin does not see :
 * scripts, functions, modules, transaction control. A script can delete or
 * flush ; the catch-all action is what grants that.
 */
export const KNOWN_ARBITRARY: ReadonlySet<string> = new Set([
  'EVAL',
  'EVALSHA',
  'EVAL_RO',
  'EVALSHA_RO',
  'FCALL',
  'FCALL_RO',
  'FUNCTION',
  'SCRIPT',
  'MODULE',
  ...TRANSACTION_CONTROL,
]);

/** Server, connection and replication administration. Costs the catch-all action. */
export const KNOWN_ADMIN: ReadonlySet<string> = new Set([
  'ACL',
  'AUTH',
  'BGREWRITEAOF',
  'BGSAVE',
  'CLIENT',
  'CLUSTER',
  'COMMAND',
  'CONFIG',
  'DEBUG',
  'FAILOVER',
  'HELLO',
  'LASTSAVE',
  'LATENCY',
  'MEMORY',
  'MIGRATE',
  'MONITOR',
  'MOVE',
  'PSYNC',
  'QUIT',
  'REPLICAOF',
  'RESET',
  'RESTORE',
  'ROLE',
  'SAVE',
  'SELECT',
  'SHUTDOWN',
  'SLAVEOF',
  'SLOWLOG',
  'SWAPDB',
  'SYNC',
  'WAIT',
  'WAITAOF',
]);

/**
 * Verb → class, built once. A verb listed in two classes is a table error
 * and fails the import (that is, the gateway boot) rather than silently
 * taking whichever class was read last.
 */
const COMMAND_CLASS: ReadonlyMap<string, RedisCommandClass> = buildCommandTable([
  ['read', KNOWN_READS],
  ['write', KNOWN_WRITES],
  ['delete', KNOWN_DELETES],
  ['flush', KNOWN_DESTRUCTIVE],
  ['arbitrary', KNOWN_ARBITRARY],
  ['admin', KNOWN_ADMIN],
]);

function buildCommandTable(
  classes: ReadonlyArray<readonly [RedisCommandClass, ReadonlySet<string>]>,
): ReadonlyMap<string, RedisCommandClass> {
  const table = new Map<string, RedisCommandClass>();
  for (const [cls, verbs] of classes) {
    for (const verb of verbs) {
      const other = table.get(verb);
      if (other !== undefined) {
        throw new Error(`upstash-redis command table: '${verb}' is both ${other} and ${cls}.`);
      }
      table.set(verb, cls);
    }
  }
  return table;
}

/** A Redis command name : ASCII only, so upper-casing it cannot fold another script into a known verb. */
const VERB = /^[A-Za-z][A-Za-z0-9._-]*$/;

function hasOption(args: readonly string[], from: number, options: ReadonlySet<string>): boolean {
  return args.slice(from).some((a) => options.has(a.toUpperCase()));
}

/** The options of `SET` that give the key a time to live, relative or absolute. */
const EXPIRY_OPTIONS: ReadonlySet<string> = new Set(['EX', 'PX', 'EXAT', 'PXAT']);
const STREAM_TRIM: ReadonlySet<string> = new Set(['MAXLEN', 'MINID']);
const STORE: ReadonlySet<string> = new Set(['STORE', 'STOREDIST']);

/** `STORE` writes the result to a key, and deletes that key when the result is empty. */
const storesResult = (command: readonly string[]): boolean => hasOption(command, 2, STORE);

/**
 * Writes that are a deletion on some arguments. Each predicate reads the
 * whole command (verb first) and answers "this one removes data" ; it errs
 * towards yes — an option name found where a value may sit is a deletion.
 */
const ESCALATIONS: Readonly<Record<string, (command: readonly string[]) => boolean>> = {
  // SET key value [options] : any expiry removes the key when it elapses.
  SET: (command) => hasOption(command, 3, EXPIRY_OPTIONS),
  // XADD key [MAXLEN | MINID …] : trimming evicts entries.
  XADD: (command) => hasOption(command, 2, STREAM_TRIM),
  SORT: storesResult,
  GEORADIUS: storesResult,
  GEORADIUSBYMEMBER: storesResult,
};

/**
 * The one reading of a Redis command, shared by `parts` and the
 * executor so that what is split is what is sent : a flat, non-empty
 * array whose first element is a non-empty string and whose other elements
 * are strings or finite numbers (rendered as text). `null` for anything
 * else — a nested array, an object, a boolean, `null`, a non-finite number.
 */
export function redisCommandOf(value: unknown): string[] | null {
  if (!isList(value) || value.length === 0) return null;
  const words: string[] = [];
  for (const element of value) {
    if (typeof element === 'string') words.push(element);
    else if (typeof element === 'number' && Number.isFinite(element)) words.push(String(element));
    else return null;
  }
  if (typeof value[0] !== 'string' || value[0].length === 0) return null;
  return words;
}

/** The upper-cased verb of a readable command ; `''` when it is not a command name. */
export function verbOf(command: readonly string[]): string {
  const verb = command[0] ?? '';
  return VERB.test(verb) ? verb.toUpperCase() : '';
}

/**
 * The class of one command (verb first, as `redisCommandOf` returns it).
 * A verb the table does not hold is `arbitrary` : the catch-all, never a
 * narrower class.
 */
export function redisCommandClass(command: readonly string[]): RedisCommandClass {
  const verb = verbOf(command);
  const cls = COMMAND_CLASS.get(verb);
  if (cls === undefined) return 'arbitrary';
  // nosemgrep: unsafe-dynamic-method -- verb is in COMMAND_CLASS (checked above), upper-cased; the table is an own-property literal
  if (cls === 'write' && ESCALATIONS[verb]?.(command) === true) return 'delete';
  return cls;
}

/**
 * The classes of a pipeline or a MULTI / EXEC body : one class per command,
 * deduplicated, least severe first. An unreadable command is `arbitrary` ;
 * transaction-control verbs add nothing to the commands they wrap ; a body
 * with no command to read (empty, or control verbs only) is `arbitrary`.
 */
export function classifyRedisCommands(commands: readonly unknown[]): RedisCommandClass[] {
  const found = new Set<RedisCommandClass>();
  for (const raw of commands) {
    const command = redisCommandOf(raw);
    if (command === null) {
      found.add('arbitrary');
      continue;
    }
    if (TRANSACTION_CONTROL.has(verbOf(command))) continue;
    found.add(redisCommandClass(command));
  }
  if (found.size === 0) return ['arbitrary'];
  return CLASS_ORDER.filter((cls) => found.has(cls));
}

/** The classes of the `command` argument of `execute` : one command, or a body of commands. */
export function classesOfExecute(command: unknown): readonly RedisCommandClass[] {
  if (Array.isArray(command) && command.length > 0 && command.every((c) => Array.isArray(c))) {
    return classifyRedisCommands(command);
  }
  const single = redisCommandOf(command);
  return [single === null ? 'arbitrary' : redisCommandClass(single)];
}

/** The `databaseId` argument (snake_case accepted), `undefined` when absent. */
export function databaseArg(args: Readonly<Record<string, unknown>>): unknown {
  return args.databaseId ?? args.database_id;
}

/** Refusal of a database ref that is not one path segment, shared with `execute`. */
const MALFORMED_DATABASE = 'databaseId: malformed database ref';

/**
 * Resolve the database a call touches, for `parts` and `execute` alike, among
 * the resources given: the account's known ones for `parts`, the mission's for `execute`.
 * The explicit argument wins and must name one of them by its id, or one the mission reaches
 * by its name (the resource's display name, Upstash's `database_name`, matched exactly;
 * `resourceByName`, P923) : the answer is always the resource's id, a `pathIdent`, whichever
 * branch found it — it is a segment of the Management API path, and the name is never sent. A
 * name no mission database bears is declined as an id no database bears (`unknownResource`),
 * whatever the account holds under it; a name several mission databases share is declined
 * naming their ids. Absent, the database is never deduced, even when one alone is given ;
 * every refusal says to name one with `databaseId`. A refusal names no database outside the
 * mission: those given to `parts` may lie outside it, and `list_databases` lists the ones the
 * mission reaches.
 */
export function resolveDatabase(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  required: boolean,
  account?: PartsAccount,
): { ref: string | null } | Denial {
  // The account, the root (SDK 6), is never a database.
  const own = resources.filter((r) => r.service === SERVICE_ID && r.type !== ACCOUNT_TYPE);
  const given = databaseArg(args);
  if (given === undefined) {
    return required
      ? { denied: `databaseId: argument missing; name one with databaseId. ${PICK_HINT}` }
      : { ref: null };
  }
  const byRef = own.find((r) => r.ref === given);
  if (byRef !== undefined) return refOf(byRef);
  if (typeof given === 'string') {
    const byName = resourceByName(own, account, (r) => r.displayName === given, {
      type: DATABASE_TYPE,
      argument: 'databaseId',
      value: given,
    });
    if (byName !== undefined) return 'denied' in byName ? byName : refOf(byName);
  }
  // No ref, and no resource's name: a value no resource bears, unless it is no name at all
  // (`givenName`), so a name outside the mission and one nowhere read alike (P923).
  const explicit = pathIdent(given) ?? givenName(given);
  if (explicit === null) return { denied: MALFORMED_DATABASE };
  return unknownResource(DATABASE_TYPE, explicit);
}

/** The resource's id as the call sends it : it reaches the request path like an argument does. */
function refOf(resource: Resource): { ref: string } | { denied: string } {
  const ref = pathIdent(resource.ref);
  return ref === null ? { denied: MALFORMED_DATABASE } : { ref };
}

/** Where a refused call finds the databases it may name (`list_databases` keeps to the mission). */
const PICK_HINT = `${TOOL.listDatabases} lists the ones you can name.`;
