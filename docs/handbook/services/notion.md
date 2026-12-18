---
title: Notion plugin
tracks:
  - plugins/notion/src/
  - plugins/notion/scripts/
  - plugins/notion/README.md
  - plugins/notion/porting/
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

> The resource tree below is the 5.x one, regenerated when 5.x is removed; the SDK 6 tree is in [SDK 6: tree, use cases and default limits](#sdk-6-tree-use-cases-and-default-limits).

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

## SDK 6: tree, use cases and default limits

- **Tree** ([`src/resource-types.ts`](../../../plugins/notion/src/resource-types.ts)): the
  workspace chosen at consent is the root; each joined teamspace and the private pages are the
  spaces under it (`parent` = the workspace id). Discovery lists the workspace first: its ref is
  the workspace id `notion-get-self` gives (a tool of Notion's MCP server no agent is given), as
  a Notion id, its name the workspace's name, else `Notion workspace <id>`. The tool declares no
  output schema; `workspaceOf` reads `workspace_id`, `workspaceId` or `workspace.id`. An answer
  without an id stops discovery: no root is invented. `spacesOf` never returns the workspace,
  so a `space` argument naming it is refused. Pages and databases are no type: they are found
  by search, never listed, and the space is what a person sorts. ⚠ The live answer of
  `notion-get-self` was not checked; its description promises "the workspace ID and name".
- **Split** ([`src/parts.ts`](../../../plugins/notion/src/parts.ts), read by `readNotionCall`):
  `list_spaces` and a fetch of `notion://docs/…` are one part on the root (`rootResourceOf`;
  declined when discovery did not list it). Every other call gives one part per target of
  `readNotionCall` on its space, the action its 5.x slice touched; a move is on the space it
  leaves and on the one it enters; several pages of one call on one space are one part.
- **Porting table** ([`porting/action-ids.yaml`](../../../plugins/notion/porting/action-ids.yaml)):
  every action keeps its id; the fallback `notion.uncategorized-write` falls (`tombe`).
- **Use cases** ([`src/demo.ts`](../../../plugins/notion/src/demo.ts), replayed by
  `tests/unit/sdk6.test.ts`), on a heavy day of an agent working in a product team's wiki:
  find its way (4 runs), research a topic across two teamspaces (25), answer from a tracker
  (10), follow the discussions (12), close one (4), write meeting notes (6), keep a spec current
  (10), log bugs (5), jot an idea or copy a template (4), set up a tracker (1), tidy up (3),
  undo a trash (1).
- **The rule of the margin** (lot 8, from risk model §4.6): default limit = the busy day of
  the use cases × 2 (row 1), × 1.5 (row 2), × 1.25 (row 3), × 1 (row 4), rounded up in
  1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300,
  400, 500… The busy day is a heavy working day, not an average one, and every action is
  reached by a use case. Templates then multiply by ×1, ×3, ×10 (Careful, Trusting,
  Autonomous). The rate ceiling is the service's speed and does not follow this rule.

| Action                                                                         | Row | Busy day | ×    | Default limit | Rate ceiling  |
| ------------------------------------------------------------------------------ | --- | -------- | ---- | ------------- | ------------- |
| List the spaces of the mission (`notion.read-spaces`)                          | 1   | 4        | 2    | 8 per day     | 10 per minute |
| Read Notion's MCP documentation (`notion.read-docs`)                           | 1   | 10       | 2    | 20 per day    | 20 per minute |
| Read pages, search them and read database descriptions (`notion.read-content`) | 1   | 195      | 2    | 400 per day   | 30 per minute |
| Query database entries in bulk (`notion.query-databases`)                      | 2   | 20       | 1.5  | 30 per day    | 10 per minute |
| Read comments and discussions (`notion.read-comments`)                         | 2   | 12       | 1.5  | 20 per day    | 10 per minute |
| Create or duplicate a page (`notion.page-create`)                              | 1   | 14       | 2    | 30 per day    | 10 per minute |
| Change a page's content or properties (`notion.page-update`)                   | 3   | 26       | 1.25 | 40 per day    | 15 per minute |
| Move a page (`notion.page-move`)                                               | 2   | 3        | 1.5  | 5 per day     | 2 per minute  |
| Move a page to the trash (`notion.page-trash`)                                 | 3   | 3        | 1.25 | 4 per day     | 2 per minute  |
| Bring a page back from the trash (`notion.page-restore`)                       | 2   | 1        | 1.5  | 2 per day     | 2 per minute  |
| Create a database (`notion.database-create`)                                   | 1   | 1        | 2    | 2 per day     | 2 per minute  |
| Change a database's columns (`notion.database-update`)                         | 3   | 2        | 1.25 | 3 per day     | 2 per minute  |
| Add an entry to a database (`notion.entry-create`)                             | 1   | 15       | 2    | 30 per day    | 10 per minute |
| Add a comment (`notion.comment-create`)                                        | 1   | 12       | 2    | 25 per day    | 5 per minute  |
| Edit, delete or resolve a comment (`notion.comment-edit`)                      | 3   | 8        | 1.25 | 10 per day    | 5 per minute  |

- **Why these margins.** Reads, new pages, entries and comments are row 1: twice the day. A
  database query (a whole table in one call, people's names), comments read and a move (it
  changes who can open the pages) are row 2. An overwrite of a page (old text only in page
  history), a trash, a change of columns (a removed column takes its values) and a comment
  edit are row 3, held close to the day. The limits are far below the 5.x quotas (3000 reads
  a day): those were never sized from a day of work; a mission that needs more raises its
  label.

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
- **The classifier never infers the space from an id**: every tool takes `space`, required even
  when one space alone is given (SDK 6: `parts` reads the account's known spaces, and a refusal
  names no space and counts none, sending to `list_spaces`), and all slices are emitted under `space[S]`, except the two root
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
