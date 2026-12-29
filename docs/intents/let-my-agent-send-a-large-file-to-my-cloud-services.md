---
title: Let my agent send a large file to my cloud services
status: implemented
actors: [developer, consultant]
spec: [../spec/vaubaan-gateway.md, ../spec/gateway-risk-model.md]
last_reviewed: 2026-12-29
---

# Let my agent send a large file to my cloud services

As a person whose agent builds files (a release archive, a video, a PDF, a database dump), I want
it to put a file in a storage bucket of mine and hand a time-limited read link to another tool,
so that a service that fetches files by URL (Mux, Meta Ads, Miro) gets my file without me
uploading it by hand and without the file being public.

Operator decision P992 (2026-12-26): a plugin for an S3-compatible bucket (Cloudflare R2,
Tigris, Scaleway, OVH, Backblaze B2, Supabase Storage…), no upload link of the gateway's own;
tried end to end on an OVH bucket on 2026-12-29 (P996). The file goes in the call, base64, as
Supabase `upload_object` does; the agent gets a presigned read link, never a write link nor the
keys. Why: ADR
[an-s3-bucket-hands-the-agent-read-links-only](../decisions/an-s3-bucket-hands-the-agent-read-links-only.md);
the plugin: [handbook](../handbook/services/s3.md). Files of a mail:
[Let my agent pass on the files of my mail](let-my-agent-pass-on-the-files-of-my-mail.md).

## Connect an S3-compatible bucket with an access key

requires: account
creates: resource
anchors: plugins/s3/src/credential.ts, plugins/s3/src/s3.ts, plugins/s3/src/execute.ts, plugins/s3/tests/unit/credential.test.ts, plugins/s3/tests/unit/plugin.test.ts
spec: ../spec/gateway-risk-model.md#2-the-resource-tree

## Put a file in a bucket

requires: mission, resource, label
creates: event
relieves: files-i-upload-by-hand
anchors: plugins/s3/src/call.ts, plugins/s3/src/execute.ts, plugins/s3/src/parts.ts, plugins/s3/tests/unit/plugin.test.ts
spec: ../spec/gateway-risk-model.md#4-the-actions

## Put a file of any size in a bucket through a one-time upload link

status: proposed
requires: mission, resource, label
creates: event
relieves: files-i-upload-by-hand
acceptance:

- An s3 tool, given a bucket, a key and the file's size, answers a `curl` PUT command to a secret gateway URL valid 15 minutes; the approval and the counter apply to that call
- That PUT, with no login, puts the object in the bucket, streamed: a file of about 100 MB leaves the gateway's memory flat, and the answer names the key, size and ETag
- A second PUT on the same link, a PUT after 15 minutes, a PUT with an unknown secret and a body larger than the announced size are each refused, and nothing reaches the bucket
- Each upload is recorded in the mission's activity; the gateway keeps only a fingerprint of the secret
- No tool answers with a write link signed by the storage service (spec §2.4); the MCP request body stays at 4 MiB

## Hand another tool a time-limited read link

requires: mission, resource, label
creates: event
relieves: files-i-upload-by-hand
anchors: plugins/s3/src/call.ts, plugins/s3/src/s3.ts, plugins/s3/src/sigv4.ts, plugins/s3/tests/unit/plugin.test.ts, plugins/s3/tests/unit/sigv4.test.ts
spec: ../spec/gateway-risk-model.md#4-the-actions

## List and remove the files of a bucket

requires: mission, resource, label
creates: event
anchors: plugins/s3/src/execute.ts, plugins/s3/src/actions.yaml, plugins/s3/tests/unit/plugin.test.ts
spec: ../spec/gateway-risk-model.md#4-the-actions
