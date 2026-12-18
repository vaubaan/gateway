---
title: OneDrive plugin
tracks:
  - plugins/onedrive/src/
  - plugins/onedrive/package.json
last_reviewed: 2026-12-16
---

# OneDrive plugin — handbook

`@vaubaan/plugin-onedrive`: five tools of its own on Microsoft Graph v1.0 (`/me/drive`), personal
OneDrive and OneDrive for work or school alike, with an access token from the client serving
`microsoft` on the instance: Vaubaan's installed-app client on a local instance
([local-instance-carries-installed-oauth-clients](../../decisions/local-instance-carries-installed-oauth-clients.md)),
a broker or an own client elsewhere ([broker contract](../oauth-broker-contract.md)). One resource
per account, its drive, or one per folder the owner names; no service label. Rules common to every
plugin: [services README](README.md).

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

## Invariants

- **Nothing reaches the root** (SDK 5.0, root word "microsoft account"): both macro-actions and
  the fallback sit at `drive`. **The drive is never `[*]`**: a slice `drive[*]` would name no
  drive and land on root, so classify refuses a ref the slice grammar cannot carry
  (`driveRefOutsideGrammar`), and discovery refuses an address that would make one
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
