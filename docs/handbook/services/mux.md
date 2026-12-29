---
title: Mux plugin
tracks:
  - plugins/mux/src/
  - plugins/mux/README.md
last_reviewed: 2026-12-29
---

# Mux plugin — handbook

`@vaubaan/plugin-mux`: Mux Video and Mux Data over `https://api.mux.com`. The model and its reasons
are product rules: spec [`mux.md`](../../spec/mux.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/resource-types.ts` and `src/actions.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
environment  · root, the account itself
│  ▸ Read videos, live streams and playback metrics
│  ▸ Import a video from a URL or rename a video
│  ▸ Delete a video
│  ▸ Add or remove a playback id
│  ▸ Make a video or live stream public
│  ▸ Create, enable, disable a live stream, or reset its key
│  ▸ Delete a live stream
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/mux/src/call.ts) — `readCall`, the one reader: declared
  arguments, environment, then the tool (an unknown one refused by `readTool`'s default) and
  grammars, then the slices `parts` reads its actions from **and** the request.
- [`src/parts.ts`](../../../plugins/mux/src/parts.ts) — the parts of a call, read off the
  same `readCall`; [`src/actions.yaml`](../../../plugins/mux/src/actions.yaml) and
  [`src/resource-types.ts`](../../../plugins/mux/src/resource-types.ts) declare what they name.
- [`src/demo.ts`](../../../plugins/mux/src/demo.ts) — the demo environment and the use cases the
  default limits come from (below).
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
- **No upload URL reaches the agent** (Mux 3.0.0, P994, spec §2.4 of
  [vaubaan-gateway-02-domain](../../spec/vaubaan-gateway-02-domain.md)): Mux's direct upload
  answers a URL Mux signs, which lets whoever holds it send a file billed to the environment: a
  credential of its own. `create_direct_upload` and `get_direct_upload` (whose answer carries
  the same URL) are not offered; `LEFT_OUT_TOOLS` in `src/identity.ts` says why, as Miro's
  `LEFT_OUT_UPSTREAM_TOOLS` does for its upload URL tools. An agent that sends a video calls
  `create_asset` with a public `https` URL (a bucket's read link, a CDN), then `get_asset` until
  it is ready.
- **Publishing is its own call**: `create_asset` and a live stream's recordings get no playback
  policy; a playback id is added by `create_playback_id`, or by
  `create_live_stream` with `playback_policy`, which then also has the playback parts.
- **Playback is its own action**: a playback change is `playback-write`, never `asset-write`.
- **Layered deletions**: deleting an asset is `asset-write` and `asset-delete`; a live stream
  `live-write` and `live-delete`; a public playback id gives `playback-write` with
  `playback-public`: a label allowing only the harder act gains nothing.
- An import URL is `https`, without credentials; Mux fetches it from its own network.
- Requests are built field by field; undeclared arguments are refused by the shared reader.
- **The environment is the root** (SDK 6, single-resource account, risk model §4.7): every
  part is on it, and its default label holds everything. Discovery gives it the type
  `environment`. A call runs on it without naming it; an `environment` argument must be it, and
  a refusal names and counts no environment. The root is read with the SDK's `rootResourceOf`: a
  resource without the type is none, and of two, neither (`ROOT_UNKNOWN`).
- **Porting table** (frozen in [migration 0083's inputs](../../../apps/gateway/migrations/inputs/0083/inputs.json)):
  every id is kept but the fallback `mux.uncategorized-write`, which drops (`tombe`).

## Use cases and default limits

The test kit replays the use cases of `src/demo.ts` on one invented environment and counts the
calls of a busy working day per action (`tests/unit/sdk6.test.ts`): a heavy day, not an average
one, and every action reached by at least one use case. Each default limit is that day times
the headroom of the action's row (risk model §4.6: about twice the day for a harmless read, tight
for an act that cannot be repaired), rounded up to the next number of 1, 2, 3, 4, 5, 6, 8, 10, 12,
15, 20, 25, 30, 40, 50, 60, 80, 100…: ×2 in row 1 (harmless), ×1.5 in row 2 (worth a look),
×1.25 in row 3 (repairable at a price), ×1 in row 4 (cannot be repaired). The templates then
multiply it by 1, 3 or 10 (Careful, Trusting, Autonomous), so a low default stays workable.

Use cases (runs per busy day): publish a product video (10), import from a bucket (6), publish
a teaser publicly (3), check playback health (8), run a live event (2), rotate a leaked stream key
(1), remove an old video (4), retire a live stream (1).

| Action                                                                     | Row | Busy day | Default limit |
| -------------------------------------------------------------------------- | --- | -------- | ------------- |
| Read videos, live streams and playback metrics (`mux.read-video`)          | 1   | 89       | 200 per day   |
| Import a video from a URL or rename a video (`mux.asset-write`)            | 2   | 26       | 40 per day    |
| Delete a video (`mux.asset-delete`)                                        | 4   | 4        | 4 per day     |
| Add or remove a playback id (`mux.playback-write`)                         | 3   | 15       | 20 per day    |
| Make a video or live stream public (`mux.playback-public`)                 | 3   | 3        | 4 per day     |
| Create, enable, disable a live stream, or reset its key (`mux.live-write`) | 3   | 8        | 10 per day    |
| Delete a live stream (`mux.live-delete`)                                   | 4   | 1        | 1 per day     |

The rate ceilings are the 5.x rate limits, unchanged: they protect Mux's API, never a user's
right.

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

- `environment: 'x' is not the environment of this account` → leave `environment` out (a call
  runs on the account's own), or connect the token of the other environment as a second account.
- `this token has no Mux Video permission` at paste → generate a token with Mux Video.
- A live stream's key is needed by a person → the Mux dashboard shows it; no tool returns it.
- An agent asks for `create_direct_upload` → withdrawn in 3.0.0 (above): put the file where Mux
  can fetch it over public `https` (a bucket's read link) and call `create_asset` with that URL.
