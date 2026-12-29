---
title: Mux service — spec
status: draft
---

# Mux service — spec

> **Status:** draft, 2026-12-01. _What_ the Mux service exposes and _why_; _how_: the
> [Mux handbook](../handbook/services/mux.md). Vocabulary: [vaubaan-gateway](./vaubaan-gateway.md)
> §0; risk model: [gateway-risk-model](./gateway-risk-model.md).

## 0. Vision

The gateway's **video** service: an agent lists and reads a product's videos and live streams,
imports a video, publishes or withdraws it, starts and stops a live stream, and reads how playback
goes. The model is organised around **who can watch** (a public playback id makes a video
reachable by anyone holding its URL) and **what cannot come back** (a deleted video is gone). A
secret that lets someone broadcast as the product (a stream key) never reaches the agent.

## 1. Vocabulary

An account ([vaubaan-gateway](./vaubaan-gateway.md) §0) is here what one Mux access token
authenticates: one Mux environment.

- **Environment** — a Mux environment (Production, Development…): its videos and live streams; the
  one resource of an account, since a token works in one environment only.
- **Asset** — a video stored and encoded by Mux.
- **Playback id** — what a player names to play an asset or a live stream; `public` (anyone with
  the URL) or `signed` (a token the product signs is needed).
- **Live stream** — an ingest point an encoder broadcasts to, recorded as assets.
- **Stream key** — the secret an encoder presents to broadcast on a live stream.
- **Playback metric** — an aggregate of Mux Data over the environment's views (startup time,
  rebuffering, views…).

## 2. Data model

One plane, `video`, rooted at `environment`: `asset` (with the verb leaf `delete`),
`live-stream` (with the verb leaf `delete`), `playback` (the playback ids of one asset or live
stream, keyed by its id, with the leaf `public`), and the synthetic `metrics`.

## 3. Account and resources

### 3.1 Credential

One **access token** (an id and a secret), made in the Mux dashboard for one environment, with Mux
Video Read and Write and Mux Data Read. Its environment is read from Mux at paste.

### 3.2 Resources

One resource per account: its environment (ref: the environment id), named after it. The owner
labels its environment (`prod`, `staging`, `dev`).

### 3.3 Mission scope

Every call is the account's environment: the token reaches nothing else. A mission that holds two
Mux accounts names the environment (`environment`).

## 4. Secrets

- A **stream key** is never returned: every `stream_key` field of an answer, at any depth, is
  replaced by a placeholder; the person reads it in the Mux dashboard.
- Signing keys, webhooks and access tokens are not exposed (§8).
- No **upload URL** is returned: Mux's direct upload answers a URL Mux signs, a credential of its
  own ([vaubaan-gateway-02-domain](./vaubaan-gateway-02-domain.md) §2.4), so it is not offered;
  a video enters Mux by import from a public `https` URL (§5).

## 5. Risk catalog

Ids are `mux.<name>`.

- `read-video` — assets, live streams (stream keys withheld) and playback metrics.
- `asset-write` — import a video **from a URL**, which Mux downloads from wherever it points, or
  encoding and storage are billed. Change an asset's title or passthrough.
- `playback-write` — add or remove a playback id; removing one breaks every player that uses it.
- `playback-public` — make an asset or a live stream playable by **anyone with its URL** (touched
  with `playback-write`).
- `asset-delete` — delete an asset (touched with `asset-write`): its video is gone,
  **irreversibly**.
- `live-write` — create, enable, disable a live stream, or reset its stream key (an encoder using
  the old key is cut off).
- `live-delete` — delete a live stream (touched with `live-write`).
- `uncategorized-write` — the fallback; no tool reaches it.

No risk is label-scoped: the owner labels Mux environments (by name or by hand), a mission holds
the labels or environments it needs, and staging versus production is decided by what it holds.

## 6. Classification

1. Every slice is rooted at the account's environment.
2. A playback policy is `public` or `signed`; `public` adds the `public` leaf. DRM is refused. An
   imported video and a live stream's recordings get no playback id: publishing is
   always its own call, except a live stream created with a policy, which also emits its playback
   slice.
3. Identifiers (asset, playback id, live stream) are Mux ids, letters and digits; anything
   else is refused, never escaped.
4. An import URL is an `https` URL; any other scheme is refused.
5. Refused at classification: an unknown tool; an argument the tool does not declare; an
   environment outside the mission.

## 7. Guarantees at execution

1. The call is classified again before execution; each request is built field by field.
2. Every answer goes through the stream key redaction before it reaches the agent.

## 8. Out of scope

Direct uploads (§4), signing keys (URL and system), webhooks, playback restrictions, DRM, simulcast targets, Mux
Robots, per-view data (Mux Data views carry viewers' IP addresses), transcription vocabularies.

## 9. Open points

- **Preset budgets are provisional**, as for every service.
