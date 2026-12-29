---
title: A file larger than an MCP call goes up a one-time upload link, a door of the host streamed to the service
status: accepted
date: 2026-12-29
author: Renaud Pelissier (product owner, P1001), drafted with Claude
---

# A file larger than an MCP call goes up a one-time upload link, a door of the host streamed to the service

## Context

An agent's file reaches a bucket inside a tool call, base64 in the MCP request body, which the
door bounds at 4 MiB (`DEFAULT_MAX_REQUEST_BODY_SIZE` of the MCP SDK): about 3 MiB of file. The
videos an agent hands to Mux or Meta Ads are larger. Raising the bound costs about ten times the
body in memory per call, for every mission (measured 2026-12-29: 152 MB for a 16 MiB body); the
storage service's presigned write link is a write credential, which spec §2.4 forbids (P997); an
upload door of the gateway was rejected in P992, then chosen by the operator in P1001 once the two
others were measured. [protocol-doors-belong-to-the-host](protocol-doors-belong-to-the-host.md)
says how such a door is built: by the host, opened to plugins through an SDK capability.

## Decision

A second protocol door of the host, `PUT /upload/<service>/<secret>`, opened to plugins by the SDK
capability `objectUpload` (`ObjectUploadCapability`, SDK 6.2.0):

- **The link is made by a tool call.** The plugin names an MCP tool (`linkTool`, `s3__create_upload_link`)
  decided like any call: parts, rights, approval, counter, audit. Its `execute` asks the host for
  the link (`ctx.openUploadLink`, given only to that tool): one object (the plugin's target, a
  bucket and a key), its announced size, 15 minutes. The answer is a `curl -T` command.
- **The link carries no login.** Its secret, 32 random bytes, is the only authority; the gateway
  keeps its SHA-256, the mission, the account, the target and the size, never the secret.
- **One use, checked by the host.** The first `PUT` claims the link in one write before any byte
  goes on; a second, a late one, an unknown secret, a body whose `Content-Length` is not the
  announced size, or a mission or account no longer active are refused with nothing sent.
- **Streamed.** The host hands the request body as a stream, with its size, to the plugin's
  `put`; the plugin sends it to the service as it arrives. For S3, SigV4 signs the headers with
  `x-amz-content-sha256: UNSIGNED-PAYLOAD`: the body is not hashed, hence not held.
- **Each upload is one audit entry** under the capability's `uploadTool` (not an MCP tool, as
  `gitRemote.pushTool`): allowed, the bytes sent, the service's failure if any. It is not counted
  again: the link's call was.

## Consequences

- Spec §2.4 now allows a write link opened by the gateway (one object, one use, bounded in time
  and size); a write link signed by the storage service stays forbidden. Spec §4.1 quinquies
  describes the door.
- The size an upload can reach depends on the agent's bandwidth: Node's server stops receiving a
  request body after 5 minutes (`requestTimeout`), whatever the link's 15 minutes. A single S3
  `PUT` stops at 5 GiB, the bound of an announced size.
- `UNSIGNED-PAYLOAD` in a header-signed `PUT` (graded 2026-12-29, sources in the
  [s3 handbook](../handbook/services/s3.md)): verified by the docs of AWS, Google and Cloudflare
  R2, and by Supabase's source; strong for OVH io and Scaleway (rclone, which each documents,
  sends it by default); weak for OVH's legacy Swift offer (inferred from Swift's s3api, version
  unknown). None of them tried for real. A store that refuses it fails the first upload, after
  the link is spent. The streaming signature (`STREAMING-AWS4-HMAC-SHA256-PAYLOAD`) is the
  fallback, not built, and would not serve R2: R2 does not support Streaming SigV4.
- The Next proxy does not run on `/upload/`, as on `/git/`: it would buffer the body.
- A host older than SDK 6.2.0 does not give `openUploadLink`: the plugin's link tool answers that
  this gateway does not offer upload links yet.
- A plugin still owns no route and sees neither the mission, the link nor the secret.

## Rejected alternatives

### The MCP request body raised to 16 MiB

Twelve MiB of file at most, about 150 MB of memory per call on machines whose size is not known,
and a model cannot write megabytes of base64 into a call anyway.

### A presigned write link of the storage service

No bytes through the gateway, and bound to one key, but a write credential all the same (spec
§2.4, P997): it can be used again and again until it expires, and nothing revokes it short of
deleting the access key at the service. Any size, too, unless the size is signed into it. The
gateway's link is spent by its first upload, of exactly the size announced.

### Multipart upload through MCP calls

S3 parts are at least 5 MiB but the last, more than one call can carry under the 4 MiB bound.
