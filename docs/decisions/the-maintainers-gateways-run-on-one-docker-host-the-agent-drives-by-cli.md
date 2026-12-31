---
title: The maintainers' gateways and OAuth broker run in Docker on one host the agent drives by CLI, never through a Vaubaan gateway
status: accepted
date: 2026-12-30
author: Renaud Pelissier
---

# The maintainers' gateways and OAuth broker run in Docker on one host the agent drives by CLI, never through a Vaubaan gateway

## Context

The agents developing the gateway reached GitHub, Fly and Cloudflare through a Vaubaan gateway of
their own, the dogfood: its git door, its missions, its approvals. Every change the agents needed
on that gateway had to ship before they could work again: a blocking loop at every change, in the
operator's words. Vaubaan Cloud, which hosted the gateways and the broker on Fly, is
paused until the gateway is stable; users self-host or run the desktop app.

## Decision

dalae, fiabilis-ai-dev and the OAuth broker run as Docker containers on vps-rp, behind one TLS
proxy, at their `*.vaubaan.app` addresses. The repository's agent reaches GitHub, the
`vaubaan.app` DNS and vps-rp with credentials from its own environment and their CLI tools, never
through a Vaubaan gateway; there is no dogfood.

## Consequences

- Whoever holds the agent's environment and its SSH key to vps-rp reaches every gateway's master
  key, a client's data on dalae and the broker's sealing key, with no mission, budget or approval
  in between: those credentials and main's protection are the trust boundary, each credential
  scoped to the least it needs ([gateway-release-and-migration](../handbook/gateway-release-and-migration.md)).
- No script, workflow or procedure of the repository needs a running Vaubaan instance to build,
  merge, release or deploy.
- Vaubaan Cloud's code and procedures (the Fly deploy, the image copy, the console's pin of each
  release) stay, marked paused, ready for its restart.
- The broker moves with its sealing key: a new key ends every refresh token the gateways hold.
- In use since 2026-12-31 (operator's go, P1023): dalae, fiabilis-ai-dev and the broker moved from
  Fly to vps-rp, the Fly machines of the gateways stopped, their volumes kept.

## Rejected alternatives

### Keep the dogfood as the agents' door

It is the blocking loop itself: the gateway under development gates its own development.

### Point the agents' missions at dalae or fiabilis-ai-dev

The same loop on another instance, with a client's data behind it.

### Stay on Fly, with direct Fly tokens

It keeps paying for Vaubaan Cloud's hosting while Cloud is paused, and three apps to deploy one by
one where one host runs them together.
