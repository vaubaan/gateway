---
title: Upstash Redis plugin
tracks:
  - plugins/upstash-redis/src/
  - plugins/upstash-redis/README.md
last_reviewed: 2026-12-16
---

# Upstash Redis plugin — handbook

`@vaubaan/plugin-upstash-redis`: Upstash Management API and each database's REST data API under one
plane, the database as resource, labelled by its owner only; no action depends on a label. No upstream MCP server.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/resource-types.ts` and `src/actions.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  ▸ List the databases of the mission (Management API)
│  ▸ Create a new database (Management API)
└─ database  · sorted by rules on name (`*-prod`) or by hand
      ▸ Read database details / stats (Management API reads)
      ▸ Read Redis data (GET, KEYS, SCAN, HGETALL, LRANGE, SMEMBERS, TTL, DBSIZE)
      ▸ Write Redis data (SET, HSET, LPUSH, SADD — without a time to live)
      ▸ Delete keys, fields, members or entries — now, or by a time to live or a move (DEL, UNLINK, HDEL, LPOP, EXPIRE, SET … EX, RENAME)
      ▸ FLUSHDB / FLUSHALL — mass data deletion via the execute tool
      ▸ Generic execute — scripts, administration and any uncategorized Redis command
      ▸ Delete an entire database (Management API)
      ▸ Rename database (Management API)
      ▸ Read usage statistics
```

<!-- resource-tree:end -->

## SDK 6: tree, use cases and default limits

- **Tree** ([`src/resource-types.ts`](../../../plugins/upstash-redis/src/resource-types.ts)):
  the Upstash account the key belongs to is the root, its Redis databases under it
  (`parent` = the account's ref). The account's ref is its email: Upstash names the account by
  nothing else (the Basic auth user the key was just accepted with; no endpoint gives an
  account id), so discovery lists `{ type: account, ref: <email> }` first. `resolveDatabase`
  and the filtered list never take the account for a database. A new database is named on the
  account before it exists (`creates`), so the default rule places it at once: a database
  whose name holds `prod` is labelled `production`, a label that starts with no rights. Key
  spaces are no type: nobody sorts keys by hand.
- **Split** ([`src/parts.ts`](../../../plugins/upstash-redis/src/parts.ts), read by
  `resolveDatabase` and the command table of `call.ts`): `list_databases` and
  `create_database` are one part on the root (`rootResourceOf`; declined when discovery did not
  list it), every other call one part per action on its database. The 5.x layers are kept on
  purpose: a key read is also `read-database-metadata`, a deletion (`del`, `expire`, `set` with
  a time to live) also `write-data`, a flush and an arbitrary command also `write-data`. One
  action alone would widen a label through the port. Checked against the 5.x classifier on
  every sample before its removal (lot 7).
- **Porting table** (frozen in [migration 0083's inputs](../../../apps/gateway/migrations/inputs/0083/inputs.json)):
  every action keeps its id; the fallback `upstash-redis.uncategorized-write` falls (`tombe`).
- **Use cases** ([`src/demo.ts`](../../../plugins/upstash-redis/src/demo.ts), replayed by
  `tests/unit/sdk6.test.ts`), on a heavy day of an agent working on a shop's caches: survey the
  databases (3 runs), debug a cache entry (20), seed test data (4), invalidate the cache after a
  deploy (10), run a command the tools lack (3), reset staging (1), open a preview database
  (1), close one (1).
- **The rule of the margin** (lot 8, from risk model §4.6): default limit = the busy day of
  the use cases × 2 (row 1), × 1.5 (row 2), × 1.25 (row 3), × 1 (row 4), rounded up in
  1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300,
  400, 500… The busy day is a heavy working day, not an average one, and every action is
  reached by a use case. Templates then multiply by ×1, ×3, ×10 (Careful, Trusting,
  Autonomous). The rate ceiling is the service's speed and does not follow this rule.

| Action                                                                                                                                                          | Row | Busy day | ×    | Default limit | Rate ceiling   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | -------- | ---- | ------------- | -------------- |
| List the databases of the mission (Management API) (`upstash-redis.read-database-list`)                                                                         | 1   | 3        | 2    | 6 per day     | 30 per minute  |
| Read database details / stats (Management API reads) (`upstash-redis.read-database-metadata`)                                                                   | 1   | 120      | 2    | 250 per day   | 120 per minute |
| Read Redis data (GET, KEYS, SCAN, HGETALL, LRANGE, SMEMBERS, TTL, DBSIZE) (`upstash-redis.read-data`)                                                           | 1   | 114      | 2    | 250 per day   | 120 per minute |
| Write Redis data (SET, HSET, LPUSH, SADD — without a time to live) (`upstash-redis.write-data`)                                                                 | 1   | 44       | 2    | 100 per day   | 30 per minute  |
| Delete keys, fields, members or entries — now, or by a time to live or a move (DEL, UNLINK, HDEL, LPOP, EXPIRE, SET … EX, RENAME) (`upstash-redis.delete-data`) | 3   | 20       | 1.25 | 25 per day    | 10 per minute  |
| FLUSHDB / FLUSHALL — mass data deletion via the execute tool (`upstash-redis.flush-database`)                                                                   | 4   | 1        | 1    | 1 per day     | 1 per minute   |
| Generic execute — scripts, administration and any uncategorized Redis command (`upstash-redis.execute-arbitrary`)                                               | 3   | 3        | 1.25 | 4 per day     | 5 per minute   |
| Create a new database (Management API) (`upstash-redis.create-database`)                                                                                        | 2   | 1        | 1.5  | 2 per day     | 2 per minute   |
| Delete an entire database (Management API) (`upstash-redis.delete-database`)                                                                                    | 4   | 1        | 1    | 1 per day     | 1 per minute   |
| Rename database (Management API) (`upstash-redis.modify-database`)                                                                                              | 3   | 1        | 1.25 | 2 per day     | 1 per minute   |
| Read usage statistics (`upstash-redis.read-stats`)                                                                                                              | 1   | 3        | 2    | 6 per day     | 30 per minute  |

- **Why these margins.** Reads and plain writes are row 1: twice the day. Creating a database
  is row 2 (it may cost money). A deletion of keys, an arbitrary command and a rename are row
  3, held close to the day. A flush and a database deletion are row 4 (nothing comes back
  without a backup): exactly the day, one each. The limits are far below the 5.x quotas (5000
  data reads a day): those were never sized from a day of work; a mission that needs more
  raises its label.

## Start here

- [`src/call.ts`](../../../plugins/upstash-redis/src/call.ts) — the command table of
  `execute` (six verb sets), `resolveDatabase`, `redisCommandOf`.
- [`src/execute.ts`](../../../plugins/upstash-redis/src/execute.ts) — the pinned REST endpoint,
  redaction, discovery.
- [`tests/unit/command-table.test.ts`](../../../plugins/upstash-redis/tests/unit/command-table.test.ts)
  — one class per command, deletions in disguise; `parts-by-tool.test.ts` — the actions of
  each tool.

## Invariants

- **The same Redis command costs the same actions whichever tool carries it**, and a command the
  plugin cannot read is never cheaper than the catch-all (`execute-arbitrary`). Each verb is in
  exactly one set; a verb in two fails the import, so the gateway does not boot.
- **Whatever makes data go away, now or later, is a deletion**: every expiry, relative or absolute
  (a one-second TTL is a deletion in all but name); the moves (`RENAME`, `LMOVE`…); `*STORE` and
  `BITOP` (an empty result deletes the destination). Writes escalated by an argument
  (`ESCALATIONS`): `SET … EX|PX|EXAT|PXAT`, `XADD … MAXLEN`, `SORT … STORE`; an option name where a
  value may sit counts as the option. The `set` tool with `ex` / `px` present, whatever the value.
- Verbs are read as ASCII `[A-Za-z][A-Za-z0-9._-]*`, then case-insensitive: `ſet` or `ınfo` is
  unknown. A command is a flat non-empty array of strings or finite numbers, else unreadable →
  catch-all. Pipelines and MULTI bodies cost the union; the executor refuses them anyway, but the
  split does not rely on it.
- **The REST endpoint is pinned to Upstash**: the token is posted there, so the Management API
  answer does not choose the destination; `restEndpointOf` rebuilds `https://<label>.upstash.io`
  from one DNS label.
- Management answers lose every credential-like field at any depth (`CREDENTIAL_LIKE_FIELD`); the
  REST token is never returned.
- The database ref is the only identifier in a URL: refused outside `pathIdent`, never escaped
  (`/redis/database/..` would become `/redis/`,
  [ADR](../../decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md)). Keys travel in
  the JSON body; no part names a key.
- **`databaseId` takes the id or the exact name of a database; the part and the URL carry the
  id**, through the one `resolveDatabase` that `parts` and `execute` share. `parts`
  reads the account's known databases (the gateway then checks the mission reaches the one named),
  `execute` the mission's. The id wins over a name, and a name resolves among the databases the
  mission reaches first (`resourceByName`, `PartsAccount.reached`, 6.1.0, P923): one of the same name
  outside the mission changes nothing for a mission database, and a name no mission database bears is refused to the agent as an id no database bears (`unknownResource`, the gateway answers `label-not-in-mission`), whatever the account holds; when exactly one database outside the mission bears it, the split lands on that database, which the gateway refuses the same, and only the "reach this resource" request the person answers names it. A value that is no id but printable text of at most 256 characters (`givenName`) is declined as an id no database bears; only other values are malformed. A name two mission databases share is refused naming their ids, asking for
  one. A refusal names no database outside the mission and counts none, since `parts` may see some
  outside it: it says to name one with `databaseId` and sends to `list_databases`. An absent
  `databaseId` is never deduced, even when one database alone is given (porting guide, "What a
  refusal of parts() says").
- **`list_databases` answers the mission's databases only** (`{ databases, note }`): the account
  list is fetched, then kept to the refs of `ctx.resources`. Its part sits on the root, the
  account.
- **The tree**: root is the "account". Only `list_databases` and `create_database` name no
  database: `read-database-list` and `create-database` sit on the root, apart, so a mission can
  list without creating. Every other action sits on the database; `delete-database` is its own
  action, never given by a key deletion (`delete-data`).
- **Discovery is capped at 200 databases** (`MAX_DISCOVERED_DATABASES`): a list cut at it is
  returned `truncated`.

## Traps

- `write-data` still overwrites: writing or renaming over a key destroys the old value without
  `delete-data`. That is a Redis write.
- `execute-arbitrary` grants everything on its database: scripts are not read.
- A cache write with a TTL needs `delete-data` next to `write-data`.
- The name `databaseId` accepts is the gateway resource's display name, set at discovery: a database
  renamed at Upstash (`rename_database` included) answers to its old name until the account's
  resources are refreshed, while `list_databases` already shows the new one. The id always works.
- A data tool without a `databaseId` is refused, even when one database alone is given; a
  management tool acts on the database the call names.

## Outside the repo

- Credential: the account `email` and a Read/Write Developer API key (Upstash console → Account →
  Developer API), with an expiry Upstash does not say back. Checked at paste with `GET /v2/teams`.
  No refresh. Accounts made through Vercel or Fly have no Developer API.

## Procedures

- **A harmless verb lands on `execute-arbitrary`**: add it to exactly one set in `call.ts`
  (`KNOWN_READS` only if no argument can make it write), add a row to `command-table.test.ts`, bump
  the plugin minor version.
- **A new Upstash REST domain**: change `restEndpointOf` with its tests.

## Debug

- `the Management API named a host that is not an Upstash REST endpoint` → nothing was sent; see the
  procedure above.
- `DEL`, `LPOP`, `EXPIRE k 60`, `SET k v EX 60`, `RENAME` refused for `delete-data` → intended.
- `mockFetch: unexpected POST https://…upstash.io` in a test → the data route must match the pinned
  endpoint.
