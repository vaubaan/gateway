---
title: Notion plugin
tracks:
  - plugins/notion/src/
  - plugins/notion/scripts/
  - plugins/notion/README.md
last_reviewed: 2026-12-16
---

# Notion plugin — handbook

`@vaubaan/plugin-notion`: a rewrap of Notion's MCP server (`https://mcp.notion.com/mcp`,
[rewrap-official-mcps](../../decisions/rewrap-official-mcps.md)), connected as the person who signs
in, with a client the gateway registers itself
([oauth-client-registered-by-the-gateway](../../decisions/oauth-client-registered-by-the-gateway.md),
amendment 2026-12-03 of
[one-place-to-authorize-services-token-first](../../decisions/one-place-to-authorize-services-token-first.md)).
One resource per **space**: a teamspace the person joined, or `private`, their Private section.
Rules common to every plugin: [services README](README.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
workspace  · root, the account itself
│  ▸ List the spaces of the mission
│  ▸ Read Notion's MCP documentation
└─ teamspace or private space  · sorted by rules on name (`client-*`) or by hand
   │  ▸ Read pages, search them and read database descriptions
   │  ▸ Query database entries in bulk
   │  ▸ Read comments and discussions
   │  ▸ Add a comment
   │  ▸ Edit, delete or resolve a comment
   │  ▸ Create or duplicate a page
   │  ▸ Change a page's content or properties
   │  ▸ Create a database
   │  ▸ Add an entry to a database
   │  ▸ Move a page
   │  ▸ Move a page to the trash
   │  ▸ Bring a page back from the trash
   │  ▸ Change a database's columns
   │  ▸ Uncategorized Notion write
   └─ page
      └─ database
```

<!-- resource-tree:end -->

## Start here

- [`src/place.ts`](../../../plugins/notion/src/place.ts) — the filter that keeps a call in its
  space.
- [`src/call.ts`](../../../plugins/notion/src/call.ts) — `readNotionCall`, shared by classify and
  execute: the space, the ids each argument names, what is forwarded.
- [`src/identity.ts`](../../../plugins/notion/src/identity.ts) — offered and left-out tools.
- [`src/discovery.ts`](../../../plugins/notion/src/discovery.ts) — teamspaces and Private.
- [`scripts/capture-upstream-tools.ts`](../../../plugins/notion/scripts/capture-upstream-tools.ts)
  — recaptures `src/upstream-tools.json`.

## Invariants

- **A filter, not a proof**
  ([ADR](../../decisions/notion-resource-is-a-teamspace-filtered-not-proven.md), threat model A49,
  accepted by the owner on 2026-12-03). Before a call leaves, every page, database or comment it
  names is placed in the call's space from Notion's own answers, again on every call (no cache):
  Private when its top ancestor (`<ancestor-path>` of `notion-fetch`, the page itself when empty)
  is in `notion-list-private-pages`; teamspace R when `notion-search` in R for its title returns
  its id. Anything else is refused, never inferred.
- **The classifier never infers the space from an id**: every tool takes `space` (or the single
  Notion space of the mission), and all slices are emitted under `space[S]`, except the two root
  leaves below. The model is flat under the space.
- **The tree (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):**
  root is the "workspace". `list_spaces` emits `spaces-list.R` and a fetch of
  `notion://docs/<name>` emits `docs.R`, with `space` optional (checked when given): a slice
  naming a space would be decided on that space's label. Both sit in "List spaces"
  (`browse-workspace`, at root), as `read-spaces` and `read-docs`, split from `read-content`
  with `carries_rights_of`. Every other group and the fallback sit at the space; a move across
  two spaces is decided on both spaces' labels, by design.
- A data source (`collection://…`) is placed through its database: the call names the database,
  which is placed, and its `notion-fetch` must list the data source in a `<data-source>` tag.
- A search in a teamspace is sent with `teamspace_id`, and its results are what Notion's index
  says; a search in Private fetches and places each result, and drops the others without counting
  them.
- A move is refused unless the pages and the new parent are all in the mission; it is its own risk
  (`page-move`): who can open a page changes with its place.
- The account acts as the person (A50): no silent mode, so a mention in written content may
  notify; mentions are not filtered.
- Undeclared arguments are refused in classify and execute; Notion's `teamspace_id` and
  `filters.teamspace_ids` are never the agent's: the gateway writes `teamspace_id` from `space`.

## Traps

- `notion-fetch`'s `<ancestor-path>` can be empty for a deep page, from a copy months old
  (observed 2026-12-03): such a page is not placed in Private, and only a search places it in a
  teamspace.
- `notion-fetch` documents a `visibility` field; it was absent from every answer on 2026-12-03.
- `notion-fetch` of a database writes its data source as `<data-source url="{{collection://…}}">`
  (braces included, 2026-12-03), while its schema and relations write `collection://…` bare: only
  the tag names the database's own data sources. Reading only the bare form refused every data
  source (Notion 0.3.0, fixed in 0.3.1).
- A page just created, moved or renamed reaches Notion's search late: it is refused in a teamspace
  until then. A page with a common title may fall out of the first results and be refused too.
- `notion-get-teams` lists at most ten joined teamspaces: the others are not discovered, and
  discovery logs `Notion lists at most ten joined teamspaces`.
- Each refresh rotates the refresh token, and a retired one sent again revokes the grant: the host
  refreshes one account at a time. A refresh token lives 180 days at most: the person signs in
  again.
- Notion's rate limit (180 requests per minute, 600 on Business and Enterprise) counts the placing
  requests too: a call costs 2 to 3 requests, a Private search one per result.

## Outside the repo

- The person signs in at Notion and chooses one workspace on the consent page; a second workspace
  is a second account. Guests cannot connect.
- A workspace admin can block MCP clients that are not on Notion's approved list, or limit the
  tools an MCP client may call; the gateway then sees Notion's refusal.
- Withdrawing the grant: the gateway revokes it at `https://mcp.notion.com/token`; otherwise in
  Notion, the Settings menu, Connections, remove "Vaubaan Gateway".
- Accounts connected with an internal connection token before 0.3.0 reach nothing: the account page
  says the way is no longer offered, and the owner reconnects.

## Procedures

- **The tool list captured**: recapture with a Notion account,
  `npm run capture-upstream-tools --workspace @vaubaan/plugin-notion` (throw-away client, loopback
  redirect, PKCE; reads `tools/list` only, revokes the grant, the token never leaves the process;
  prints the differences). Then run the tests, align `identity.ts`, `call.ts`, `classify.ts`, bump
  the version. Notion's list depends on the plan and the admin: a `gone` tool is kept unless
  `--drop-gone`.

## Debug

- A page refused "Notion does not place …" → check the `space` named, wait for Notion's search to
  index a new or moved page, or give the page a distinctive title.
- A teamspace missing from the account → not joined by the person, in the trash, or beyond the
  first ten.
