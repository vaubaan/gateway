---
title: A file for another tool goes through an S3-compatible bucket, and the agent gets read links only
status: proposed
date: 2026-12-26
author: Renaud Pelissier (product owner, P992, plugin choice delegated), drafted with Claude
---

# A file for another tool goes through an S3-compatible bucket, and the agent gets read links only

## Context

Services that take a file by URL (Mux, Meta Ads, Miro) need it reachable without credentials, and
an agent's file is private. A bucket can mint a presigned link, read or write; a write link lets
whoever holds it put any bytes in the bucket until it expires, as the service's key would, which
§2.4 of the
[domain spec](../spec/vaubaan-gateway-02-domain.md#24-the-cross-cutting-invariant--the-executor-never-sees-a-service-credential)
forbids handing to an agent. A read link opens one object for a bounded time, which §2.4 allows
as an action of its own, as Supabase's `create_signed_url` already does.

## Decision

A file another tool must fetch goes through the `s3` plugin: one plugin for any S3-compatible
bucket. The file comes in the call (`put_object`, base64); the agent gets a presigned **read** link
to one object (`presign_get`, an hour by default, seven days at most), under its own action. No tool
answers with a presigned write link, the access key or its secret.

## Consequences

- A read link is a sharing act, priced as Supabase's signed URL (visibility public, row 2); its
  lifetime is bounded by the plugin and refused beyond seven days.
- A file is bounded by the gateway's MCP request body (4 MiB, base64 included); a larger file stays
  out of reach until another door exists.
- The SigV4 signing is the plugin's own: a plugin imports the SDK only, and the backup client of
  the gateway stays where it is.

## Rejected alternatives

### An upload link opened by the gateway

The gateway receives the file on a short-lived link of its own, then hands it to the service (the
earlier proposal of this decision). Rejected by the operator (P992): a new door on the gateway for
what a plugin does with a standard service.

### A presigned write link handed to the agent

No size bound and no bytes through the gateway, but it is a write credential of the bucket (§2.4).

### Supabase Storage or a drive

Supabase does it already, but needs a whole project in the mission for storage alone; Drive and
OneDrive upload text only and share nothing.
