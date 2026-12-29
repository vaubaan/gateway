---
title: Let my agent send a large file to my cloud services
status: proposed
actors: [developer, consultant]
spec: [../spec/vaubaan-gateway.md, ../spec/gateway-risk-model.md]
last_reviewed: 2026-12-29
---

# Let my agent send a large file to my cloud services

As a person whose agent builds files (a release archive, a video, a PDF, a database dump), I want
it to put a file in a storage bucket of mine and hand a time-limited read link to another tool,
so that a service that fetches files by URL (Mux, Meta Ads, Miro) gets my file without me
uploading it by hand and without the file being public.

Backlog, operator decision P992 (2026-12-26): a plugin for an S3-compatible bucket (Cloudflare R2,
Tigris, Scaleway, OVH, Backblaze B2…), no upload link of the gateway's own. The file goes in the
call, base64, as Supabase `upload_object` does; the agent gets a presigned read link, never a
write link nor the keys. Why: ADR
[an-s3-bucket-hands-the-agent-read-links-only](../decisions/an-s3-bucket-hands-the-agent-read-links-only.md).
Files of a mail:
[Let my agent pass on the files of my mail](let-my-agent-pass-on-the-files-of-my-mail.md).

## Connect an S3-compatible bucket with an access key

status: proposed
requires: account
creates: resource
spec: ../spec/gateway-risk-model.md#2-the-resource-tree
acceptance:

- The person gives an endpoint, a region and an access key with its secret; the check at paste lists the key's buckets, or says why it could not
- Each bucket the key lists becomes a resource of type bucket under the account, sorted by the account's rules
- An endpoint on a private address is refused unless the operator listed it in `plugins.private_hosts`

## Put a file in a bucket

status: proposed
requires: mission, resource, label
creates: event
relieves: files-i-upload-by-hand
spec: ../spec/gateway-risk-model.md#4-the-actions
acceptance:

- `put_object` stores the decoded base64 under the key the call names, and the answer gives its size and its ETag
- A file that takes the request over the gateway's 4 MiB MCP body bound is refused before any byte reaches the bucket
- A call on a bucket outside the mission's labels, or without the write right, is refused and stores nothing

## Hand another tool a time-limited read link

status: proposed
requires: mission, resource, label
creates: event
relieves: files-i-upload-by-hand
spec: ../spec/gateway-risk-model.md#4-the-actions
acceptance:

- `presign_get` answers an https URL that reads the object without credentials, valid one hour by default and seven days at most
- A lifetime above seven days or below one second is refused, nothing signed
- No tool answers with a write link, the access key or its secret

## List and remove the files of a bucket

status: proposed
requires: mission, resource, label
creates: event
spec: ../spec/gateway-risk-model.md#4-the-actions
acceptance:

- `list_objects` gives the keys, sizes and dates under a prefix, a page at a time
- `delete_object` removes one key and is its own action, apart from the write
