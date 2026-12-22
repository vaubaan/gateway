---
title: Google Drive plugin
tracks:
  - plugins/google-drive/src/
  - plugins/google-drive/package.json
last_reviewed: 2026-12-18
---

# Google Drive plugin — handbook

`@vaubaan/plugin-google-drive`: five tools of its own on Google's Drive REST API v3
(`https://www.googleapis.com/drive/v3`, uploads on `…/upload/drive/v3`), with an access token from
the client serving `google` on the instance: Vaubaan's installed-app client on a local instance
([local-instance-carries-installed-oauth-clients](../../decisions/local-instance-carries-installed-oauth-clients.md)),
a broker or an own client elsewhere ([broker contract](../oauth-broker-contract.md)). One resource
per account, its drive, or one per folder the owner names; no service label. 2.0.0 declares SDK 6
([ADR](../../decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md)): the Google
account is the root, each drive or folder a resource of type `drive` under it. Discovery lists
the root first (type `account`, ref the account's address); `readDriveCall` never resolves to
it, and `parts` declines with `ROOT_UNKNOWN` when the root is missing (an account discovered
before 2.0.0: reconnect it). Rules common to every plugin: [services README](README.md).

The resource tree below is the 5.x one, regenerated when 5.x is removed; the SDK 6 tree is in the introduction above.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
google account  · root, the account itself
│  (no action: nothing reaches the google account)
└─ drive or folder  · sorted by rules on name (`*@acme.com`) or by hand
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

- [`src/call.ts`](../../../plugins/google-drive/src/call.ts) — `readDriveCall`, shared by classify
  and execute: the drive, the folder and file ids, the name, the text and its type, the page;
  undeclared arguments refused.
- [`src/execute.ts`](../../../plugins/google-drive/src/execute.ts) — one request per tool (two for
  `read_file`: the metadata, then the export or the bytes), discovery from `GET /about`.
- [`src/folders.ts`](../../../plugins/google-drive/src/folders.ts) and
  [`src/place.ts`](../../../plugins/google-drive/src/place.ts) — the Folders setting, and the proof
  that an item lies under a folder.
- [`src/risk-catalog.yaml`](../../../plugins/google-drive/src/risk-catalog.yaml) — four risks in two
  macro-actions: `read` (`file-list`, `file-read`) and `write` (`folder-create`, `file-upload`).
- SDK 6: [`src/resource-types.ts`](../../../plugins/google-drive/src/resource-types.ts) (root
  `account`, then `drive`), [`src/actions.yaml`](../../../plugins/google-drive/src/actions.yaml) (the
  same four ids), [`src/parts.ts`](../../../plugins/google-drive/src/parts.ts) (one part per call, on
  the drive or folder `readDriveCall` resolved), [`src/demo.ts`](../../../plugins/google-drive/src/demo.ts)
  and [migration 0083's frozen inputs](../../../apps/gateway/migrations/inputs/0083/inputs.json) (only the
  fallback `google-drive.uncategorized-write` falls).

## Invariants

- **Nothing reaches the root** (SDK 5.0, root word "google account"): both macro-actions and the
  fallback sit at `drive`, since every slice names its drive or folder. The root card shows the
  "nothing reaches" line.
- **Reading what files are called and reading what they hold are two risks**: `list_folder` and
  `search_files` are `file-list` (`folder[f].R`, `file[*].R`); `read_file` is `file-read`
  (`file[id].content.R`, the verb leaf `content`).
- **Writes only create**: `upload_file` is `drive[d].file.W`, `create_folder` `drive[d].folder.W`.
  No tool shares, deletes or changes permissions; the three are `excludedTools`, refused by name.
- **Uploading asks first at Careful and Trusting**: `file-upload` is `costly` (row 3): a file in a
  shared folder is seen at once by its members and the agent cannot take it back.
- The drive ref is the account's address with `@` written `~`; an agent may name it either way.
  A mission holding one drive needs no `drive` argument.
- Identifiers: a file or folder id is `[A-Za-z0-9_-]{1,128}` (`root` included), percent-encoded
  into the path after `pathSegment` refused `/ ? # %`; it lands in `q` as a quoted literal
  (`queryLiteral` escapes `\` and `'`). The plugin builds each request field by field.
- **Two barriers, two roles**: the grammar (`fileId`) checks the id's shape and refuses `a b`, `*`;
  `pathSegment` checks only the URL path structure (one segment: not empty, no dot segment,
  no `/ ? # % \` nor control character, then percent-encoded). It lets a well-formed-but-wrong
  value through encoded (`a b` → `a%20b`), so the grammar is the shape barrier; each is proved
  alone in `tests/unit/identifiers.test.ts`.

## Folders

([ADR](../../decisions/drive-folder-is-a-resource-proven-by-its-parents.md)) The account setting
`folders` takes folder links (`…/folders/<id>`, `?id=<id>`) or ids, separated by spaces or commas,
case kept. While it names one, discovery returns one resource per folder, ref
`<drive ref>/<folder id>`, named by its path ("My Drive / Clients / Acme", a shared drive by its
name), and no whole-drive resource; an entry that names no folder fails the refresh with a
`CredentialRefusal` that names it.

- **Proof, not filter**: before anything is sent or returned, `execute` walks `parents`
  (`files.get?fields=id,parents`, one request per level, at most 50) from every item the call names
  (the folder listed or written into, the file read, each search result) until it meets the folder.
  An item Drive does not find, with no parent the account can open (shared with the person, the top
  of My Drive or of a shared drive), with several parents, or met twice is refused; search results
  are dropped without being counted. `root` is never under a folder.
- **Shortcuts are never followed**: their target is an id like any other, proven when the agent names it.
- **The setting is read at each call**: a folder it no longer names, or the whole drive while it
  names folders, is refused before any request, even before the refresh stales the resource.
- A call on a folder without `folderId` / `parentId` acts on the folder itself.
- Memo within one call only: a search of 50 results in one folder costs the search plus one
  request per distinct parent on the way up.

## What a refusal of parts() says

`parts` receives every resource of the account, the mission's and the others, so a refusal repeats only what the agent gave and points to where it finds what it may name: it names no resource and counts none (porting guide, "What a refusal of parts() says"; `assertDeclinesTellNothing` in `tests/unit/sdk6.test.ts`). A drive or folder is a type below the root, so `drive` is **required** on every tool, even on an account holding one: a call without it is declined `drive: argument missing; …` (`DRIVE_MISSING`), never sent to the only drive. A ref that is not one of the resources given is declined as not known, repeating the ref. Google Drive has no list tool: the refusal points to the mission's catalog (`/mcp/catalog`), which lists the drives and folders the mission reaches. An account holding no drive lists nothing and says so in no refusal.

## Demo data, use cases and default limits

`src/demo.ts` is the demo data (Alice, office manager of an invented design studio, two folders in
the Folders setting) and the use cases; `tests/unit/sdk6.test.ts` replays them and fails when a
call does not split or a busy day passes a default limit. A busy day is a heavy working day of one
assistant agent on one Google account: twenty questions answered from the documents (two searches,
two files read each), six client folders browsed before a call, three reports filed, one project
folder set up.

The rule of the margin (lot 8, from risk model §4.6): default limit = the busy day × 2 for row 1
(harmless), × 1.5 for row 2, × 1.25 for row 3, × 1 for row 4 (cannot be repaired), rounded up to
the next of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250,
300, … The templates then multiply by 1, 3 and 10 (Careful, Trusting, Autonomous). Rate ceilings
are the service's speed and did not change.

| Action                                                   | Row | Busy day | Default limit |
| -------------------------------------------------------- | --- | -------- | ------------- |
| List folders and search files (`google-drive.file-list`) | 1   | 55       | 120 per day   |
| Read what a file holds (`google-drive.file-read`)        | 1   | 52       | 120 per day   |
| Create a folder (`google-drive.folder-create`)           | 1   | 1        | 2 per day     |
| Upload a file (`google-drive.file-upload`)               | 3   | 4        | 5 per day     |

The use cases, calls per run × runs:

- `answer-from-a-document` — 2 searches, 2 reads; 20 runs.
- `prepare-a-client-call` — 2 folder listings, 2 reads; 6 runs.
- `file-the-weekly-report` — 1 listing, 1 upload; 3 runs.
- `set-up-a-project-folder` — 1 folder created, 1 upload; 1 run.

## Traps

- **Google's documents have no bytes**: Docs, Sheets and Slides are read through `files.export`
  (Markdown, CSV of the first sheet, plain text); other Google types (forms, drawings) and binary
  files (PDF, images, Office) are refused with their type. A text file above 1 MB is refused from
  its `size` before any download, and the read is bounded anyway.
- An upload is one `multipart/related` request (metadata, then the text) with a random boundary
  absent from the text. Drive never replaces a file of the same name: both exist.
- Searches and listings exclude the trash and include shared drives (`supportsAllDrives`,
  `includeItemsFromAllDrives`): the account sees what it can open, not only My Drive.
- A download that Google answers with a redirect fails (`redirect: 'error'`, like every transport
  request): the access token is never sent to another host.

## Outside the repo

- **`drive` is a restricted scope**: until Vaubaan's Google client passes Google's review with a
  CASA assessment, the consent screen warns "Google hasn't verified this app" and at most 100
  people may grant it. The plugin's page says so; the Calendar verification is submitted without
  `drive` so that it is not held up.
- The client's Google Cloud project (on a local instance: `vaubaan-desktop`, brand vaubaan.com)
  must have the **Google Drive API** enabled and `drive` in its data access list.
- The scope is in the provider table (`packages/oauth-providers`), so a broker could serve it too,
  with its own Google review.
- Service facts read in Google's Drive API v3 reference (2026-11-27): `files.list` (`q`,
  `orderBy`, `pageToken`), `files.get` (`alt=media`), `files.export`, `files.create` (multipart
  upload, folders), `about.get`, the search query terms.

## Debug

- "Google did not grant access to your Drive files" at discovery or on a call → the person unticked
  the Drive box on the granular consent; reconnect and tick it.
- 403 `accessNotConfigured` → the Drive API is off in the client's Google Cloud project.
