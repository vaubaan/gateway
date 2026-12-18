---
title: Mux plugin
tracks:
  - plugins/mux/src/
  - plugins/mux/README.md
last_reviewed: 2026-12-16
---

# Mux plugin — handbook

`@vaubaan/plugin-mux`: Mux Video and Mux Data over `https://api.mux.com`. The model and its reasons
are product rules: spec [`mux.md`](../../spec/mux.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  (no action: nothing reaches the account)
└─ environment  · sorted by rules on name (`prod*`) or by hand
   │  ▸ Read videos, uploads, live streams and playback metrics
   │  ▸ Import a video from a URL, open an upload, or rename a video
   │  ▸ Add or remove a playback id
   │  ▸ Make a video or live stream public
   │  ▸ Delete a video
   │  ▸ Create, enable, disable a live stream, or reset its key
   │  ▸ Delete a live stream
   │  ▸ Uncategorized write
   └─ asset
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/mux/src/call.ts) — `readCall`, the one reader: tool, declared
  arguments, environment, grammars, then the slices **and** the request.
- [`src/execute.ts`](../../../plugins/mux/src/execute.ts) — Basic auth, `withholdStreamKeys`, the
  array query syntax, `whoami` and discovery.
- [`src/credential.ts`](../../../plugins/mux/src/credential.ts) — the two fields, the guide and
  `verify`.

## Invariants

- **One account is one environment**: a Mux token works in one environment only, so discovery
  returns that one resource (`whoami`). A mission holding two Mux accounts names the
  `environment`; the gateway runs the call with the account holding it.
- **No stream key reaches the agent**: every answer goes through `withholdStreamKeys`, which
  replaces every `stream_key` field at any depth (live stream, simulcast target). Signing keys are
  not tools.
- **Publishing is its own call**: `create_asset`, `create_direct_upload` and a live stream's
  recordings get no playback policy; a playback id is added by `create_playback_id`, or by
  `create_live_stream` with `playback_policy`, which then also emits the playback slice.
- **Playback slices are keyed by the asset or live stream**, under `playback`, not under `asset`:
  `asset[**].W` would otherwise make every playback change touch `asset-write`.
- **Layered deletions**: `asset[a].delete.W` touches `asset-write` and `asset-delete`;
  `live-stream[l].delete.W` (`delete` is the virtual last leaf there) `live-write` and
  `live-delete`.
- An import URL is `https`, without credentials; Mux fetches it from its own network.
- Requests are built field by field; undeclared arguments are refused by the shared reader.
- **Nothing reaches the root** (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):
  the root word is "account", and every call names the environment, so every group and the
  fallback sit at `environment`. The root card shows only "nothing reaches the account".

## Traps

- A 204 (`DELETE`, `enable`, `disable`) carries no body: `execute` answers `{ "done": true }`.
- Mux Data reads `timeframe[]=7:days`: `queryOf` writes arrays with `[]`.
- Permissions cannot be added to a token: a missing one means a new token, pasted again.
- `whoami` answers every token whatever its permissions, so `verify` checks `video:*` itself.

## Outside the repo

- An **access token** made by an admin on Settings › Access Tokens, for one environment, with Mux
  Video Read and Write and Mux Data Read. It does not expire; revoking it at Mux ends the account.
- The owner may label the environment's resource in the gateway (`prod`, `dev`…); Mux's own
  `environment_type` is kept in the resource's metadata only.

## Debug

- `environment 'x' is not a Mux environment of this mission` → select the account's environment,
  or connect the token of the other environment as a second account.
- `this token has no Mux Video permission` at paste → generate a token with Mux Video.
- A live stream's key is needed by a person → the Mux dashboard shows it; no tool returns it.
