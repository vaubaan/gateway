/**
 * Classifier of the `upstash-redis` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7 ; docs/spec/vaubaan-gateway.md §10
 *            ("a classification error is a security hole").
 * Handbook : docs/handbook/services/upstash-redis.md.
 *
 * Pure : no IO, no credential, no `Date`. A dedicated tool maps to exactly
 * one slice ; an unknown tool, a database the mission does not hold, or an
 * ambiguous database is `denied` — never mapped to a broad slice.
 *
 * Conventions :
 *   - the database ref comes from `databaseId` (or `database_id`), the id or
 *     the exact name of a resource given, and the slice names its id ;
 *     absent, a data tool is refused, even when one database alone is given ;
 *   - two account-level tools need no database (`list_databases`,
 *     `create_database`) but still refuse a foreign `databaseId` ;
 *     `list_databases` answers the mission's databases alone (`execute`),
 *     so its `account.database[*]` slice is an upper bound ; both name no
 *     database, so they sit at root, the Upstash account (SDK 5.0) ;
 *   - the environment is the owner's label on the database resource : the
 *     slice carries `database[<id>]`, which the host's default
 *     `resourceEnvResolver` maps to the label — no plugin hook needed ;
 *   - the database ref is a segment of the Management API path : it goes
 *     through `pathIdent` (one path segment, no dot, no separator), whether
 *     it comes from its id or from its name, and
 *     `execute` resolves it with the same `resolveDatabase` ;
 *   - keys are embedded as idents when slice-safe and replaced by `[*]`
 *     otherwise (glob patterns, multi-key DEL) — the catalog patterns match
 *     any ident there, so audit precision is all that is lost. A key never
 *     reaches a URL : the command travels as a JSON array in the body ;
 *   - `keys`, `scan` and `dbsize` read the whole key space : `[*]`, whatever
 *     else the call carries ;
 *   - `execute` is routed on the Redis command it carries (the command
 *     table below) : every command belongs to exactly one class — read,
 *     write, delete, flush, arbitrary execution, administration — and the
 *     same command costs the same risk whichever tool carries it (a DEL
 *     through `execute` carries the `delete` marker of the `del` tool) ;
 *   - **whatever makes data go away is a deletion**, at once or later : a
 *     key given a time to live (EXPIRE, SETEX, SET … EX) is removed when it
 *     elapses, and a move (RENAME, LMOVE, SMOVE…) takes a key or an element
 *     out of its source. All carry the `delete` marker, which the catalog
 *     prices as `write-data` AND `delete-data` : a mission that accepted
 *     writes alone cannot delete by setting a one-second TTL ;
 *   - a command the classifier cannot read (unknown verb, empty or
 *     non-string verb, an argument that is neither a string nor a finite
 *     number, a `command` that is not an array) is the `execute` marker,
 *     the catch-all risk — never a narrower class ;
 *   - a `command` made of commands (a pipeline, a MULTI / EXEC body) is
 *     classified command by command and costs the union of their classes.
 */

import {
  ANY_IDENT,
  isList,
  type ClassifyOutcome,
  type Resource,
  type Slice,
  type SliceSegment,
  PATH_IDENT,
  pathIdent,
} from '@vaubaan/plugin-sdk';

import {
  type RedisCommandClass,
  redisCommandOf,
  verbOf,
  classesOfExecute,
  resolveDatabase,
} from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { ACCOUNT_TOOL_NAMES, DATA_TOOL_NAMES, MANAGEMENT_TOOL_NAMES } from './tools.ts';

/** The SDK's path identifier grammar, re-exported for this plugin's modules. */
export { PATH_IDENT, pathIdent };

/**
 * A Redis key that may be embedded in a slice : slice DSL ident characters
 * (`slice-dsl.ts` bracket grammar), 128 at most. A key is never part of a
 * URL — the command travels as a JSON array — so this grammar decides only
 * what the audit shows : a key with `:` (`session:123`), a pattern or an
 * overlong key is NOT slice-safe and falls back to `[*]`.
 */
const KEY_IDENT = /^[a-zA-Z0-9_./~-]{1,128}$/;

/** The Redis verb of an `execute` call, upper-cased ; `''` when the command is unreadable. */
export function redisVerbOf(args: Readonly<Record<string, unknown>>): string {
  const command = redisCommandOf(args.command);
  return command === null ? '' : verbOf(command);
}

// ─────────────────────────────────────────────────────────────────────────────
// Slices
// ─────────────────────────────────────────────────────────────────────────────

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

/** Reads that send no `key` : they cover the key space, so no argument names a member. */
const KEY_SPACE_READS: ReadonlySet<string> = new Set([TOOL.keys, TOOL.scan, TOOL.dbsize]);

const DATA_WRITES: ReadonlySet<string> = new Set([TOOL.set, TOOL.hset, TOOL.lpush, TOOL.sadd]);

function slice(action: 'R' | 'W', segments: readonly SliceSegment[]): Slice {
  return { service: SERVICE_ID, path: segments, action };
}

function name(value: string): SliceSegment {
  return { kind: 'name', value };
}

function ident(value: string): SliceSegment {
  return { kind: 'ident', value };
}

/**
 * The key-space slice of a command class on a database. `arbitrary` and
 * `admin` share the `execute` marker ; a pipeline holding both yields it once.
 */
function keySpaceSlice(cls: RedisCommandClass, dbSeg: SliceSegment, keySeg: SliceSegment): Slice {
  const keySpace = [name('database'), dbSeg, name('key-space')];
  switch (cls) {
    case 'read':
      return slice('R', [...keySpace, keySeg]);
    case 'write':
      return slice('W', [...keySpace, keySeg]);
    case 'delete':
      return slice('W', [...keySpace, keySeg, name('delete')]);
    case 'flush':
      return slice('W', [...keySpace, name('flush')]);
    case 'arbitrary':
    case 'admin':
      return slice('W', [...keySpace, keySeg, name('execute')]);
  }
}

/**
 * Classify an Upstash Redis tool call into the slice(s) it touches.
 */
export function classifyUpstashRedis(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  if (!MANAGEMENT_TOOL_NAMES.has(tool) && !DATA_TOOL_NAMES.has(tool)) {
    return { denied: `unknown upstash-redis tool '${tool}'.` };
  }

  // Account tools accept a databaseId too (it is then checked, not used).
  const database = resolveDatabase(args, resources, !ACCOUNT_TOOL_NAMES.has(tool));
  if ('denied' in database) return database;
  const dbSeg: SliceSegment = database.ref !== null ? ident(database.ref) : ANY_IDENT;

  // ─── Data tools ────────────────────────────────────────────────────
  if (DATA_READS.has(tool)) {
    const keySeg = KEY_SPACE_READS.has(tool) ? ANY_IDENT : keyIdent(args.key);
    return { slices: [keySpaceSlice('read', dbSeg, keySeg)] };
  }
  if (DATA_WRITES.has(tool)) {
    // `set` with a time to live : the executor appends `EX` / `PX` whenever the
    // argument is present, whatever its value, and so does this reading.
    const expires = tool === TOOL.set && (args.ex !== undefined || args.px !== undefined);
    return { slices: [keySpaceSlice(expires ? 'delete' : 'write', dbSeg, keyIdent(args.key))] };
  }

  switch (tool) {
    // ─── Management reads ────────────────────────────────────────────
    case TOOL.listDatabases:
      return { slices: [slice('R', [name('account'), name('database'), ANY_IDENT])] };

    case TOOL.getDatabase:
      return { slices: [slice('R', [name('database'), dbSeg])] };

    case TOOL.getDatabaseStats:
      return { slices: [slice('R', [name('database'), dbSeg, name('stats')])] };

    // ─── Management writes ───────────────────────────────────────────
    case TOOL.createDatabase:
      return { slices: [slice('W', [name('account'), name('database')])] };

    case TOOL.deleteDatabase:
      return {
        slices: [slice('W', [name('database'), dbSeg, name('delete')])],
      };

    case TOOL.renameDatabase:
      return { slices: [slice('W', [name('database'), dbSeg, name('credentials')])] };

    // ─── DEL : the `delete` marker ───────────────────────────────────
    case TOOL.del: {
      const keys = isList(args.keys) ? args.keys : [];
      const keySeg = keys.length === 1 ? keyIdent(keys[0]) : ANY_IDENT;
      return { slices: [keySpaceSlice('delete', dbSeg, keySeg)] };
    }

    // ─── EXPIRE : a deletion, now (a TTL of zero or less) or when it elapses ───
    case TOOL.expire:
      return { slices: [keySpaceSlice('delete', dbSeg, keyIdent(args.key))] };

    // ─── Execute — routed on the command table ───────────────────────
    case TOOL.execute: {
      const slices: Slice[] = [];
      const seen = new Set<string>();
      for (const cls of classesOfExecute(args.command)) {
        const marker = cls === 'admin' ? 'arbitrary' : cls;
        if (seen.has(marker)) continue;
        seen.add(marker);
        slices.push(keySpaceSlice(cls, dbSeg, ANY_IDENT));
      }
      return { slices };
    }

    default:
      return { denied: `unknown upstash-redis tool '${tool}'.` };
  }
}

/** A key as an ident segment when slice-safe, `[*]` otherwise. */
function keyIdent(value: unknown): SliceSegment {
  if (typeof value === 'string' && KEY_IDENT.test(value)) return ident(value);
  return ANY_IDENT;
}
