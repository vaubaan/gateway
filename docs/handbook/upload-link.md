---
title: Upload link
tracks:
  - apps/gateway/src/server/upload/
  - apps/gateway/src/app/upload/
  - apps/gateway/src/server/store/repositories/upload-links.ts
  - apps/gateway/migrations/0086_upload_links.sql
  - packages/plugin-sdk/src/upload.ts
last_reviewed: 2026-12-29
---

# Upload link — handbook

`PUT /upload/<service>/<secret>`: a file larger than an MCP call, sent from the agent's shell and
streamed to the service. Spec: [vaubaan-gateway](../spec/vaubaan-gateway.md) §2.4, §4.1 quinquies;
ADRs [an-upload-link-is-a-door-of-the-host](../decisions/an-upload-link-is-a-door-of-the-host.md),
[protocol-doors-belong-to-the-host](../decisions/protocol-doors-belong-to-the-host.md); the one
plugin declaring it: [services/s3](services/s3.md).

## Start here

- [`packages/plugin-sdk/src/upload.ts`](../../packages/plugin-sdk/src/upload.ts) — `ObjectUploadCapability`
  (`linkTool`, `uploadTool`, `put`), `OpenUploadLink`, the 15 minutes and the 5 GiB.
- [`upload/links.ts`](../../apps/gateway/src/server/upload/links.ts) — `createUploadLinkMaker`: the
  secret, its SHA-256, the row, the URL.
- [`execution/upstream-stage.ts`](../../apps/gateway/src/server/execution/upstream-stage.ts) `forward` —
  where `openUploadLink` is given to the link tool, and to no other.
- [`upload/door.ts`](../../apps/gateway/src/server/upload/door.ts) — the PUT, in the order of its header.

## Invariants

- **The link is the call's.** It is made inside the decided call of `objectUpload.linkTool`, so
  the call's parts, rights, approval, counter and audit entry are the link's. The row carries the
  mission, the token, the account and the agent label from the call; the plugin names only the
  resource, the target and the size, and the host refuses a target that is not string to string
  or a size outside 1 byte to 5 GiB.
- **The secret is never stored nor logged**: 32 random bytes, base64url, in the URL once; the row
  is keyed by its SHA-256 (`secretHashOf`). The door's log lines name the service and the mission.
- **One use, in one write**: `UploadLinksRepo.claim` sets `used_at` only where it is null and the
  link has not expired, so two concurrent PUTs never both stream. Everything that can refuse
  without sending (unknown, used, expired, `Content-Length` absent or not the announced size,
  mission not active, account not resolving) runs before the claim and leaves the link usable;
  after the claim a failure spends it, and the answer says to ask a new one.
- **Streamed, bounded**: the body goes through a `TransformStream` that errors past the announced
  size or short of it, then to the plugin's `put` as it arrives; Node's server already stops at
  the declared `Content-Length`. An upload of 100 MiB keeps about 6 MB reachable
  (`tests/integration/upload/upload-link.test.ts`, measured with a forced collection).
- **One audit entry per upload**, under `uploadTool` (`s3__upload`), `allowed`, no risks (the
  link's call was counted), `request_bytes`, and `upstream_error` as the error's class and HTTP
  status only. Its `arguments_hash` is the fingerprint of the target and size.
- **The plugin call gate**: the door `enter`s the service for the whole upload, as the git door does.

## Traps

- The Next proxy's matcher excludes `/upload/` (`src/proxy.ts`), as `/git/`: it would buffer the
  body and cut it at `proxyClientMaxBodySize`.
- Node's HTTP server stops receiving a request body after 5 minutes (`requestTimeout`): the size
  an agent can send depends on its upload bandwidth, whatever the link's 15 minutes.
- A host older than SDK 6.2.0 gives no `openUploadLink`: the s3 plugin's link tool then answers
  `NO_UPLOAD_LINK`. A plugin must not treat its absence as an error of the service.
- The door does not admit a mission key: `admission.clientOf` is used for the audit's address only.
- Rows are deleted a day after their expiry, at the next link made (`UploadLinksRepo.add`); no sweeper.
