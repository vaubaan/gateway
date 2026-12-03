---
title: Notion plugin
tracks:
  - plugins/notion/src/
  - plugins/notion/README.md
last_reviewed: 2026-12-03
---

# Notion plugin — handbook

`@vaubaan/plugin-notion`: pages, blocks, databases (their schema and views included) and comments
under the top-level pages and databases shared with one internal connection (Notion's word for what
it called an integration). No administration, no file upload.

## Start here

- [`src/ancestry.ts`](../../../plugins/notion/src/ancestry.ts) — the walk proving a call is under its root.
- [`src/classify.ts`](../../../plugins/notion/src/classify.ts) and
  [`src/content.ts`](../../../plugins/notion/src/content.ts) — one reader (`readCall`) turns
  arguments into a typed call; JSON values checked there.
- [`src/execute.ts`](../../../plugins/notion/src/execute.ts) — walk, then requests from the typed call.
- [`src/schema.ts`](../../../plugins/notion/src/schema.ts) and
  [`src/databases.ts`](../../../plugins/notion/src/databases.ts) — database creation, schema
  changes and views: property configurations checked, options merged against Notion's answer.
- [`src/discovery.ts`](../../../plugins/notion/src/discovery.ts) — what counts as a root.

## Invariants

- **The classifier never infers the root from an id**: every content tool takes `root` (or the
  single Notion resource), and all slices are emitted under `root[R]`. The data model is flat under
  the root because a slice cannot say "any depth below"; `execute` proves the real depth.
- **`execute` walks every id to `R` before anything leaves**, reads included (the mission is a
  confidentiality boundary): the target, a new page's parent, an entry's data source,
  `after_block_id`, relation targets, page/database mentions and `link_to_page` in written content,
  a synced copy's original. Refused on a `workspace` / `agent_id` parent, an unknown parent type, an
  ancestor `404`, a cycle, an answer whose `id` differs, or more than `MAX_ANCESTRY_DEPTH` levels.
- **Walk first, checks after**: an object outside the root is refused only as "not under the shared
  root", never by its type or parent, so nothing about another root leaks.
- Memo within one call only; pages move at any time, so every call pays its walk. Secondary walks
  share bounded budgets (`MAX_*` in `execute.ts`) and decline the call when spent.
- Search results not proven under the root are **dropped silently**, never counted: a count would
  reveal other roots' titles.
- `delete_block` never trashes a page or database: the target is refused if it is one, and its
  descendants are scanned (unless `has_children: false`) and refused on any `child_page` /
  `child_database` or an exhausted budget. Synced copies are not scanned (their children belong to
  the original).
- Undeclared arguments are refused in classify and execute, **and** requests are built field by
  field, because `properties`, `children`, `filter`, `rich_text`… are forwarded as checked JSON.
  Deliberately never sent: `erase_content`, `is_archived`, a free `parent`, comment `display_name`
  (would let the agent sign as anybody).
- Writes send `notifications: { mode: "silent" }` where the endpoint accepts it; `notifications` is
  not an argument. `update_block` and comments have no silent mode, so a mention there notifies.
- **A database the agent creates is in scope with no new resource**: its parent is a page of the
  root, so the walk proves it on every later call. Discovery never lists it (only top-level shared
  pages are roots). A relation targets a `data_source_id` (never a `database_id`) proven under the
  same root; databases to link must share a root.
- **Schema changes are priced by what they do**: every `update_data_source` touches
  `schema-update`; a removal (`remove_properties`, `remove_options`) adds `schema-delete`; a
  two-way relation adds `schema-update` on the target data source (Notion adds a property there),
  from `create_database` too. A `null` property is refused: removal only through
  `remove_properties`, so classify sees it.
- **Options are never removed by omission**: `execute` reads the data source and sends, for an
  existing select / multi-select / status, its own options less `remove_options`, each given one
  merged by id or name, new ones appended. Properties are sent under their id. A change of type is
  refused (the conversion can lose values): remove, then add.
- `create_view` proves the database and the data source, then that the data source's parent is
  that database. Offered types: table, board, list, calendar, timeline, gallery (not form, chart,
  map, dashboard).
- Ids go through `notionId` (`src/ids.ts`) in canonical dashed lower case, both in classify and
  execute ([ADR](../../decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md)).

## Traps

- `Notion-Version: 2026-03-11` is a constant (`api.ts`): a database is a container of data sources;
  schema and rows live on the data source, access on the database. `archived` is gone (`in_trash`),
  append takes `position`.
- A rollup over another root's database carries its aggregates in; accepted.
- Accepted: a page moved between walk and write is written in its new place.
- Synced originals: rewriting or deleting one changes copies possibly under another root; the API
  cannot list copies, so it is not refused (the `block-delete` reason warns).
- Notion's rate limit (180 req/min per account, 600 on Business) counts requests; one tool call
  fans out to 1-~100. No retry: a `503` may follow a saved write.
- Unverified (check before 1.0): internal token expiry; trashing takes the subtree; `GET` answers on
  trashed pages; two-way relation writes; whether `PATCH /data_sources` drops the options a
  property's `options` leaves out (the merge sends them all, so either reading is safe); whether a
  status's options can be removed through the API.
- Notion documents no `notifications` field on `POST /databases`, `PATCH /data_sources` and
  `POST /views`: none is sent.

## Outside the repo

- Only the **API token of an internal connection** fits (one workspace, reaches what is shared
  with it). `verify` refuses OAuth and personal access tokens (they act as a person, across
  everything they can open).
- Created as Workspace Owner from Notion's Settings › Developer › "Open developer tools" (the
  Developer portal, `app.notion.com/developers/connections`) › Developer connections ›
  New connection, Authentication method "API token"; "No user information"; capabilities Read /
  Insert / Update content (databases and views need Insert, schema changes Update), Read / Insert comments; share only the top-level pages the agents need.
- Trap: Settings › Developer also shows "Personal access tokens (PATs)" › "New token", the most
  visible button; the guide says not to use it.
- Notion's words (connection, Developer connections, Add connection) stay Notion's in the guide;
  only our own vocabulary says "account". The renaming #222 rewrote them by mistake once.

## Debug

- A page just shared is missing → search indexing lags; it appears at the next discovery refresh.
- `403 restricted_resource` → a capability is not ticked on the account.
