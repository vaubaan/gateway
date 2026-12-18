---
title: Miro plugin
tracks:
  - plugins/miro/src/
  - plugins/miro/scripts/
  - plugins/miro/porting/
last_reviewed: 2026-12-18
---

# Miro plugin — handbook

`@vaubaan/plugin-miro`: a rewrap of Miro's official MCP server (`https://mcp.miro.com/`,
[rewrap-official-mcps](../../decisions/rewrap-official-mcps.md)), connected by OAuth with a client
the gateway registers itself
([oauth-client-registered-by-the-gateway](../../decisions/oauth-client-registered-by-the-gateway.md)).
One resource per board; no service label. Rules common to every plugin:
[services README](README.md).

> The resource tree below is the 5.x one, regenerated when 5.x is removed; the SDK 6 tree is in [SDK 6: tree, use cases and default limits](#sdk-6-tree-use-cases-and-default-limits).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
team  · root, the account itself
│  ▸ List the boards of the mission
│  ▸ Read Miro's format guides
│  ▸ Create a board
└─ board  · sorted by rules on name (`workshop-*`) or by hand
   │  ▸ Read what is on a board
   │  ▸ Read a board's details
   │  ▸ See who can open a board
   │  ▸ Add and edit content on a board
   │  ▸ Add many items in one call
   │  ▸ Record a narrated walkthrough
   │  ▸ Delete items
   │  ▸ Delete frames
   │  ▸ Rename a board
   │  ▸ Share a board, or change who can open it
   │  ▸ Uncategorized Miro write
   └─ item
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/miro/src/call.ts) — `readMiroCall`, shared by classify and
  execute.
- [`src/identity.ts`](../../../plugins/miro/src/identity.ts) — offered and left-out tools and
  arguments, locators.
- [`src/execute.ts`](../../../plugins/miro/src/execute.ts) — execution, discovery (`boardsIn`), the
  drift log (`toolDrift`).
- [`scripts/capture-upstream-tools.ts`](../../../plugins/miro/scripts/capture-upstream-tools.ts) —
  recaptures `src/upstream-tools.json`.

## Invariants

- **The gateway owns the locator**: agents never send `miro_url` (refused as undeclared); tools
  take `board` and `item_id`, and the executor writes `miro_url` (and `?moveToWidget=`) from the
  classified board. A board URL is read strictly: `https:`, host exactly `miro.com`, path
  `/app/board/<id>/`. `content_item_list_roles`'s `content_item_url` is written the same way.
- **Board ref = Miro id with each trailing `=` written `~`** (`boardRefOf` / `miroIdOf`, one to
  one), so slices, audit and approvals name the board on multi-board missions. A `board` ref in
  Miro's `=` spelling is refused, never converted; a discovered id outside the grammar is skipped
  with a warning.
- **The module refuses to load** a tool list with an unclassified tool, a board tool without its
  locator, or an unmodelled locator-like argument (`…url`, `…_id`, `board…`).
- `canvas_update_from_svg` applies a diff: what the new document no longer holds is deleted, so
  every call touches `item-delete` and `frame-delete` on `[*]` (`scribe` cannot update the canvas).
  Many-item creators also touch `bulk-create`. Writes are layered on `content-write`.
- **`board-share` is an exfiltration path**: whoever is named reads everything from then on. It is
  in `facilitator` only, behind an approval bound to the call's arguments.
- **The tree (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):**
  root is the "team". "List boards" (`read-boards`, `read-format-guide`) and "Create boards"
  (`board-create`) sit at root, since their slices name no board; `look`, `draw`, `rework`,
  `manage` and the fallback sit at the board.
- `list_boards` answers from the mission's boards (`board_search_boards`, every board of the team,
  serves discovery only). It emits the root leaf `boards-list.R`, never the boards it lists: a
  list naming boards would be decided on their labels. Upload-URL tools and telemetry arguments are never offered.
- `connector`, `tag`, `tag-link` have no tool but stay: catalog patterns name them.

## SDK 6: tree, use cases and default limits

- **Tree** ([`src/resource-types.ts`](../../../plugins/miro/src/resource-types.ts)): the team
  chosen at consent is the root, its boards under it. Discovery lists the team first: its ref is
  the `team_id` of `user_who_am_i` (a tool of Miro's MCP server no agent is given), its name the
  first `team_name` `board_search_boards` gives a board, else `Miro team <id>`. An answer without a
  team id of the grammar (digits) stops discovery: no root is invented. Each board follows with
  `parent` = the team id; a board's ref is the one of 5.x, and a board `createdMiroResources`
  reads has no parent (the answer does not name the team; the host has it from `creates`).
  `boardsOf` reads boards only, so the team is never taken for one. Items, frames and comments
  are no type: nobody sorts them by hand. Not the REST API: `GET /v1/oauth-token` and
  `GET /v2/boards` also name the team, but the token is issued by the MCP server's own
  authorization server for the MCP server (RFC 8707 audience), and the plugin reaches nothing
  else. ⚠ `user_who_am_i` is read from its captured schema; its live answer was not checked.
- **Split** ([`src/parts.ts`](../../../plugins/miro/src/parts.ts), read by `readMiroCall`):
  `list_boards`, the two format guides and `board_create` are parts on the root
  (`rootResourceOf`; declined when discovery did not list it); `board_create` also returns
  `creates: { type: board, parent: team, name }`, the name read from the same arguments, so the
  rules place the new board before it exists. Every other call has its parts on the board it
  names. The 5.x layers are kept on purpose: a bulk creation is also `content-write`, an update
  of the canvas is also `item-delete` and `frame-delete` (what the new drawing no longer holds is
  deleted). A label that held one without `content-write` could not use it under 5.x.
- **Porting table** ([`porting/action-ids.yaml`](../../../plugins/miro/porting/action-ids.yaml)):
  every action keeps its id; the fallback `miro.uncategorized-write` falls (`tombe`).
- **Use cases** ([`src/demo.ts`](../../../plugins/miro/src/demo.ts), replayed by
  `tests/unit/sdk6.test.ts`), on a heavy workshop day: sketch a flow and adjust it (15 runs),
  sort a retro's sticky notes into a table (4), answer comments (12), mock up a screen (3),
  open a workshop board and share it (2), record a walkthrough (1).
- **The rule of the margin** (lot 8, from risk model §4.6): default limit = the busy day of
  the use cases × 2 (row 1), × 1.5 (row 2), × 1.25 (row 3), × 1 (row 4), rounded up in
  1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300,
  400, 500… The busy day is a heavy working day, not an average one, and every action is
  reached by a use case. Templates then multiply by ×1, ×3, ×10 (Careful, Trusting,
  Autonomous). The rate ceiling is the service's speed and does not follow this rule.

| Action                                                        | Row | Busy day | ×    | Default limit | Rate ceiling  |
| ------------------------------------------------------------- | --- | -------- | ---- | ------------- | ------------- |
| List the boards of the mission (`miro.read-boards`)           | 1   | 15       | 2    | 30 per day    | 10 per minute |
| Read what is on a board (`miro.read-board-content`)           | 2   | 77       | 1.5  | 120 per day   | 60 per minute |
| Read Miro's format guides (`miro.read-format-guide`)          | 1   | 18       | 2    | 40 per day    | 20 per minute |
| Read a board's details (`miro.read-board-details`)            | 1   | 2        | 2    | 4 per day     | 20 per minute |
| See who can open a board (`miro.read-board-access`)           | 2   | 2        | 1.5  | 3 per day     | 10 per minute |
| Add and edit content on a board (`miro.content-write`)        | 1   | 84       | 2    | 200 per day   | 30 per minute |
| Add many items in one call (`miro.bulk-create`)               | 3   | 18       | 1.25 | 25 per day    | 5 per minute  |
| Delete items (`miro.item-delete`)                             | 3   | 15       | 1.25 | 20 per day    | 20 per minute |
| Delete frames (`miro.frame-delete`)                           | 4   | 15       | 1    | 15 per day    | 5 per minute  |
| Create a board (`miro.board-create`)                          | 3   | 2        | 1.25 | 3 per day     | 2 per minute  |
| Rename a board (`miro.board-details-write`)                   | 1   | 2        | 2    | 4 per day     | 5 per minute  |
| Share a board, or change who can open it (`miro.board-share`) | 4   | 4        | 1    | 4 per day     | 2 per minute  |
| Record a narrated walkthrough (`miro.boardcast-create`)       | 3   | 1        | 1.25 | 2 per day     | 2 per minute  |

- **Why these margins.** Listing, the format guides, drawing and renaming are row 1: twice the
  day. Board content and who can open a board are row 2 (people's names and what they wrote).
  A bulk creation, an item deletion, a new board and a walkthrough are row 3, close to the day.
  A frame deletion (a whole section of the board, no restore) and a share (what was read cannot
  be taken back) are row 4: the day itself. The 5.x quotas (5000 content reads a day) were never
  sized from a day of work; the Trusting and Autonomous templates give three and ten times the
  limits.

## Traps

- Why not REST: every REST token belongs to a Miro app, and in an approved-apps-only Enterprise org
  it came back with `"scopes": []`. The MCP server accepts dynamic client registration.
- A board summary has no id, only its `miro_url`: `boardsIn` reads board URLs and rejects item links
  and numeric ids.
- Miro's search lists a new board late (over two minutes observed): a board `board_create` made is
  read from the answer and joins the mission at once; its row is not marked stale for 15 minutes.
- Whether the server needs `initialize` is undocumented: the SDK's MCP client (`MIRO_MCP_SERVER`,
  default session mode) answers a 400/404 without a session with one, then resends with the
  `Mcp-Session-Id`. A JSON-RPC error frame, or `board_search_boards` answering `isError`, is an
  `UpstreamProtocolError` (HTTP 502 for the host), never a plain `Error`.

## Outside the repo

- On the Enterprise plan the org admin enables Miro's MCP server once; until then discovery's `403`
  is shown as a `CredentialRefusal` (`MCP_SERVER_REFUSED`) on the account page.
- The consent page makes the person pick one team: a second team is a second account.
- No revocation endpoint: remove "Vaubaan Gateway" from the Miro profile's apps.

## Procedures

- **The tool list captured**: recapture with a Miro account,
  `npm run capture-upstream-tools --workspace @vaubaan/plugin-miro` (throw-away client, loopback
  redirect, PKCE; the token never leaves the process; prints the differences). Then run the tests,
  align `LOCATOR`, `call.ts`, `classify.ts`, bump the version. **Trap:** Miro's `tools/list`
  depends on the team chosen at consent (tables, prototypes and blog posts are missing for a team
  without those features), so a `gone` tool is usually not retired: the script keeps it (2026-11-19:
  10 tools kept); `--drop-gone` only once Miro announced the removal. Every discovery compares the live
  list and logs `Miro's MCP tools differ from the plugin's model; capture them again`.

## Debug

- A board refused although it exists → it is in a label the mission does not pick, in "no label",
  or not discovered yet (created in Miro itself: hourly discovery, or "check now"). A board lands
  where the account's rules place it, one the mission created included. "is not a known Miro
  board" (from `parts`, which reads the account's boards) means not discovered; a board in a label
  the mission does not pick is refused by the gateway, which raises the label ask.
- `miro_url` refused → send `board` (ref or board URL) instead.
