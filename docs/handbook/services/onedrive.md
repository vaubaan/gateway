---
title: OneDrive plugin
tracks:
  - plugins/onedrive/src/
  - plugins/onedrive/package.json
last_reviewed: 2026-12-18
---

# OneDrive plugin — handbook

`@vaubaan/plugin-onedrive`: five tools of its own on Microsoft Graph v1.0 (`/me/drive`), personal
OneDrive and OneDrive for work or school alike, with an access token from the client serving
`microsoft` on the instance: Vaubaan's installed-app client on a local instance
([local-instance-carries-installed-oauth-clients](../../decisions/local-instance-carries-installed-oauth-clients.md)),
a broker or an own client elsewhere ([broker contract](../oauth-broker-contract.md)). One resource
per account, its drive, or one per folder the owner names; no service label. 2.0.0 declares SDK 6
([ADR](../../decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md)): the Microsoft
account is the root, each drive or folder a resource of type `drive` under it. Discovery lists the
root first (type `account`, ref the account's address); `readDriveCall` never resolves to it,
and `parts` declines with `ROOT_UNKNOWN` when the root is missing (an account discovered before
2.0.0: reconnect it). Rules common to every plugin: [services README](README.md).

The resource tree below is the 5.x one, regenerated when 5.x is removed; the SDK 6 tree is in the introduction above.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
microsoft account  · root, the account itself
│  (no action: nothing reaches the microsoft account)
└─ drive or folder  · sorted by rules on name (`*@contoso.com`) or by hand
   │  ▸ List folders and search files (names, types, dates, links)
   │  ▸ Read what a file holds
   │  ▸ Create a folder
   │  ▸ Upload a file
   │  ▸ Uncategorized write
   └─ folder
      └─ file
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/onedrive/src/call.ts) — `readDriveCall`, shared by classify and
  execute; undeclared arguments refused.
- [`src/execute.ts`](../../../plugins/onedrive/src/execute.ts) — one Graph request per tool (two for
  `read_file`: the item, then its download address), discovery from `GET /me`.
- [`src/risk-catalog.yaml`](../../../plugins/onedrive/src/risk-catalog.yaml) — the same four risks
  and two macro-actions as [Google Drive](google-drive.md).
- SDK 6: [`src/resource-types.ts`](../../../plugins/onedrive/src/resource-types.ts) (root
  `account`, then `drive`), [`src/actions.yaml`](../../../plugins/onedrive/src/actions.yaml) (the
  same four ids), [`src/parts.ts`](../../../plugins/onedrive/src/parts.ts) (one part per call, on the
  drive or folder `readDriveCall` resolved), [`src/demo.ts`](../../../plugins/onedrive/src/demo.ts)
  and [migration 0083's frozen inputs](../../../apps/gateway/migrations/inputs/0083/inputs.json) (only the
  fallback `onedrive.uncategorized-write` falls).

## Invariants

- **Nothing reaches the root** (SDK 5.0, root word "microsoft account"): both macro-actions and
  the fallback sit at `drive`. **The drive is never `[*]`**: a slice `drive[*]` would name no
  drive and land on root, so the shared reader (`resolveDrive` in `readDriveCall`) refuses a ref
  the slice grammar cannot carry before it looks the drive up, for classify, parts and execute
  alike (`driveRefOutsideGrammar`, a ref a gateway stored before discovery refused it), and
  discovery refuses an address that would make one
  (`ADDRESS_OUTSIDE_GRAMMAR`: a `+`, `'` or `%` before the `@`). A folder ref always fits (the
  `!` written `.`).
- Same model as Google Drive: listing and searching (`file-list`) apart from reading a file's text
  (`file-read`); writes only create (`folder-create`, `file-upload`, the latter `costly`, so it asks
  first at Careful and Trusting); sharing, deleting and permissions are `excludedTools`.
- Identifiers: an item id is `[A-Za-z0-9!_-]{1,256}` (`root` included); personal ids hold a `!`,
  which the slice grammar cannot carry: such a file or folder id is classified `[*]` (below the
  drive, which still names the item). A file name is checked
  against OneDrive's forbidden characters plus `%` and `#`, then becomes a path segment of the
  upload (`…/items/{parent}:/{name}:/content`). The plugin builds each request field by field.
- **Two barriers, two roles**: the grammar (`itemId`) checks the id's shape and refuses `a b`, `*`;
  `pathSegment` checks only the URL path structure (one segment: not empty, no dot segment,
  no `/ ? # % \` nor control character, then percent-encoded). It lets a well-formed-but-wrong
  value through encoded (`a b` → `a%20b`), so the grammar is the shape barrier; each is proved
  alone in `tests/unit/identifiers.test.ts`.
- **A file's text is read from its pre-authenticated download address**, never with the access
  token: `@microsoft.graph.downloadUrl` must be https on a OneDrive or SharePoint host
  (`DOWNLOAD_HOST_SUFFIXES`), else the read fails as a protocol error.
- A next page is Graph's own `@odata.nextLink`, handed to the agent as `nextPageToken` and followed
  only when it is the same path on Graph: an agent cannot point the token anywhere else.

## Folders

Same model as [Google Drive](google-drive.md#folders)
([ADR](../../decisions/drive-folder-is-a-resource-proven-by-its-parents.md)), in
[`src/folders.ts`](../../../plugins/onedrive/src/folders.ts) and
[`src/place.ts`](../../../plugins/onedrive/src/place.ts). What differs:

- An entry is an item id, or the folder's address as OneDrive shows it: personal OneDrive carries
  the item id (`?id=…%21…`), OneDrive for work or school a path (`?id=/personal/<who>/Documents/a/b`),
  resolved at Graph (`/me/drive/root:/a/b`) at discovery and again at each call to check the
  setting still names the folder. A share link (`1drv.ms`, `:f:/g/…`) names nothing. A path follows
  the folder's name: renamed, it no longer resolves and the folder leaves.
- The ref writes the id's `!` as `.` (`alice~contoso.com/D4648F06C91D9D3D.54927`), which the slice
  grammar carries; an agent may write either.
- The walk reads `parentReference.id` (`$select=id,parentReference,remoteItem`); the top of the drive
  has none. An item with a `remoteItem` (another drive's, shared with the person) is refused, at
  discovery too. Ids are compared without their case.
- A search on a folder runs `items/{folder}/search(q=…)`, and each result is proven anyway.

## What a refusal of parts() says

`parts` receives every resource of the account, the mission's and the others, so a refusal repeats only what the agent gave and points to where it finds what it may name: it names no resource and counts none (porting guide, "What a refusal of parts() says"; `assertDeclinesTellNothing` in `tests/unit/sdk6.test.ts`). A drive or folder is a type below the root, so `drive` is **required** on every tool, even on an account holding one: a call without it is declined `drive: argument missing; …` (`DRIVE_MISSING`), never sent to the only drive. A ref that is not one of the resources given is declined as not known, repeating the ref. OneDrive has no list tool: the refusal points to the mission's catalog (`/mcp/catalog`), which lists the drives and folders the mission reaches. An account holding no drive lists nothing and says so in no refusal.

## Demo data, use cases and default limits

`src/demo.ts` is the demo data (Bruno, bookkeeper of an invented accounting office, two folders in
the Folders setting) and the use cases; `tests/unit/sdk6.test.ts` replays them and fails when a
call does not split or a busy day passes a default limit. A busy day is a heavy month-end day of
one assistant agent on one Microsoft account: twenty questions answered from the clients'
statements (two searches, two files read each), six client folders gone through before a meeting,
three closing notes filed, one client folder set up.

The rule of the margin (lot 8, from risk model §4.6): default limit = the busy day × 2 for row 1
(harmless), × 1.5 for row 2, × 1.25 for row 3, × 1 for row 4 (cannot be repaired), rounded up to
the next of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250,
300, … The templates then multiply by 1, 3 and 10 (Careful, Trusting, Autonomous). Rate ceilings
are the service's speed and did not change.

| Action                                               | Row | Busy day | Default limit |
| ---------------------------------------------------- | --- | -------- | ------------- |
| List folders and search files (`onedrive.file-list`) | 1   | 55       | 120 per day   |
| Read what a file holds (`onedrive.file-read`)        | 1   | 52       | 120 per day   |
| Create a folder (`onedrive.folder-create`)           | 1   | 1        | 2 per day     |
| Upload a file (`onedrive.file-upload`)               | 3   | 4        | 5 per day     |

The use cases, calls per run × runs:

- `answer-from-a-statement` — 2 searches, 2 reads; 20 runs.
- `prepare-a-client-meeting` — 2 folder listings, 2 reads; 6 runs.
- `file-the-closing-notes` — 1 listing, 1 upload; 3 runs.
- `set-up-a-client-folder` — 1 folder created, 1 upload; 1 run.

## Traps

- Graph cannot export Word, Excel or PowerPoint as text: only text files are read (by the item's
  `file.mimeType`), up to 1 MB, refused from `size` before the download.
- An upload is a simple `PUT` (Graph's limit is 4 MB; the plugin's 1 MB);
  `@microsoft.graph.conflictBehavior=rename` keeps an existing file of the same name.
- The search is `search(q='…')` in the path, an OData literal with each quote doubled, then
  percent-encoded.

## Outside the repo

- The Entra app (on a local instance: Vaubaan's public client `0f3f084a-…`) carries the delegated
  permission `Files.ReadWrite` (the person's own files, never `Files.ReadWrite.All`), with
  `User.Read` and the OpenID scopes; no administrator's consent is needed unless the tenant's policy
  asks for it.
- Microsoft has no endpoint that revokes one refresh token: the gateway erases its copy; the person
  removes the app from their Microsoft account.
- Service facts read in Microsoft Graph v1.0's reference (2026-11-27): `driveItem` (list children,
  get, search, the download URL property), upload of small files, create folder, `/me`.

## Debug

- "Microsoft did not grant access to your files" → a permission was refused at consent, or the
  tenant needs an administrator's consent.
- A read failing with "no download address on a OneDrive host" → Microsoft answered a host outside
  `DOWNLOAD_HOST_SUFFIXES`; check the address and extend the list from Microsoft's documentation.
