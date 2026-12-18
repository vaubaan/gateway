---
title: Upstash Redis plugin
tracks:
  - plugins/upstash-redis/src/
  - plugins/upstash-redis/README.md
last_reviewed: 2026-12-16
---

# Upstash Redis plugin — handbook

`@vaubaan/plugin-upstash-redis`: Upstash Management API and each database's REST data API under one
plane, the database as resource, labelled by its owner only; no risk depends on a label. No upstream MCP server.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  ▸ List the databases of the mission (Management API)
│  ▸ Create a new database (Management API)
│  ▸ Uncategorized Upstash Redis write
└─ database  · sorted by rules on name (`*-prod`) or by hand
   │  ▸ Read database details / stats (Management API reads)
   │  ▸ Read usage statistics
   │  ▸ Read Redis data (GET, KEYS, SCAN, HGETALL, LRANGE, SMEMBERS, TTL, DBSIZE)
   │  ▸ Write Redis data (SET, HSET, LPUSH, SADD — without a time to live)
   │  ▸ Delete keys, fields, members or entries — now, or by a time to live or a move (DEL, UNLINK, HDEL, LPOP, EXPIRE, SET … EX, RENAME)
   │  ▸ FLUSHDB / FLUSHALL — mass data deletion via the execute tool
   │  ▸ Rename database (Management API)
   │  ▸ Delete an entire database (Management API)
   │  ▸ Generic execute — scripts, administration and any uncategorized Redis command
   │  ▸ Uncategorized Upstash Redis write
   └─ key space
```

<!-- resource-tree:end -->

## Start here

- [`src/classify.ts`](../../../plugins/upstash-redis/src/classify.ts) — the command table of
  `execute` (six verb sets), `resolveDatabase`, `redisCommandOf`.
- [`src/execute.ts`](../../../plugins/upstash-redis/src/execute.ts) — the pinned REST endpoint,
  redaction, discovery.
- [`tests/unit/command-table.test.ts`](../../../plugins/upstash-redis/tests/unit/command-table.test.ts)
  — one class per command, deletions in disguise.

## Invariants

- **The same Redis command costs the same risk whichever tool carries it**, and a command the
  classifier cannot read is never cheaper than the catch-all (`execute-arbitrary`). Each verb is in
  exactly one set; a verb in two fails the import, so the gateway does not boot.
- **Whatever makes data go away, now or later, is a deletion**: every expiry, relative or absolute
  (a one-second TTL is a deletion in all but name); the moves (`RENAME`, `LMOVE`…); `*STORE` and
  `BITOP` (an empty result deletes the destination). Writes escalated by an argument
  (`ESCALATIONS`): `SET … EX|PX|EXAT|PXAT`, `XADD … MAXLEN`, `SORT … STORE`; an option name where a
  value may sit counts as the option. The `set` tool with `ex` / `px` present, whatever the value.
- Verbs are read as ASCII `[A-Za-z][A-Za-z0-9._-]*`, then case-insensitive: `ſet` or `ınfo` is
  unknown. A command is a flat non-empty array of strings or finite numbers, else unreadable →
  catch-all. Pipelines and MULTI bodies cost the union; the executor refuses them anyway, but the
  classification does not rely on it.
- **The REST endpoint is pinned to Upstash**: the token is posted there, so the Management API
  answer does not choose the destination; `restEndpointOf` rebuilds `https://<label>.upstash.io`
  from one DNS label.
- Management answers lose every credential-like field at any depth (`CREDENTIAL_LIKE_FIELD`); the
  REST token is never returned.
- The database ref is the only identifier in a URL: refused outside `pathIdent`, never escaped
  (`/redis/database/..` would become `/redis/`,
  [ADR](../../decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md)). Keys travel in
  the JSON body; a key the slice grammar cannot carry becomes `[*]` (audit precision only).
- **`databaseId` takes the id or the exact name of a mission database; the slice and the URL carry
  the id**, through the one `resolveDatabase` that `classify` and `execute` share. The id wins over
  a name; a name two mission databases share is refused, asking for the id; every refusal names up
  to ten mission databases as `name (id)`.
- **`list_databases` answers the mission's databases only** (`{ databases, note }`): the account
  list is fetched, then kept to the refs of `ctx.resources`. Its slice stays
  `account.database[*]`, an upper bound.
- **The tree (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):**
  root is the "account". Only `list_databases` and `create_database` name no database: "List
  databases" (`read-database-list`, split from `read-database-metadata` with
  `carries_rights_of`) and "Create databases" (`create-database`) sit at root, as two groups so a
  mission can list without creating. Every other group sits at the database; the fallback at
  both. `delete_database` emits `database[D].delete.W`: `delete-database` is `database[*]`, never
  `[**]`, which would also match a key deletion (`database[D].key-space[K].delete.W`).

## Traps

- `write-data` still overwrites: writing or renaming over a key destroys the old value without
  `delete-data`. That is a Redis write.
- `execute-arbitrary` accepts everything in its environment: scripts are not read.
- A cache write with a TTL needs `delete-data` next to `write-data`.
- The name `databaseId` accepts is the gateway resource's display name, set at discovery: a database
  renamed at Upstash (`rename_database` included) answers to its old name until the account's
  resources are refreshed, while `list_databases` already shows the new one. The id always works.
- Without a `databaseId`, the single database applies to data tools only; a management tool acts on
  the database the call names.

## Outside the repo

- Credential: the account `email` and a Read/Write Developer API key (Upstash console → Account →
  Developer API), with an expiry Upstash does not say back. Checked at paste with `GET /v2/teams`.
  No refresh. Accounts made through Vercel or Fly have no Developer API.

## Procedures

- **A harmless verb lands on `execute-arbitrary`**: add it to exactly one set in `classify.ts`
  (`KNOWN_READS` only if no argument can make it write), add a row to `command-table.test.ts`, bump
  the plugin minor version.
- **A new Upstash REST domain**: change `restEndpointOf` with its tests.

## Debug

- `the Management API named a host that is not an Upstash REST endpoint` → nothing was sent; see the
  procedure above.
- `DEL`, `LPOP`, `EXPIRE k 60`, `SET k v EX 60`, `RENAME` refused for `delete-data` → intended.
- `mockFetch: unexpected POST https://…upstash.io` in a test → the data route must match the pinned
  endpoint.
