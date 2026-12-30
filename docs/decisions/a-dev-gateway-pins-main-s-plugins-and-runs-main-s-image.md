---
title: A dev gateway runs main's image with every plugin of main pinned, outside the catalog and its signature, and receives main only
status: proposed
date: 2026-12-30
author: Renaud Pelissier
---

# A dev gateway runs main's image with every plugin of main pinned, outside the catalog and its signature, and receives main only

## Context

A plugin change reaches a gateway only through a catalog release, and an SDK or gateway change
only through a tagged image, `release:prepare`, `release:check-pins` and a deploy per gateway
([gateway-release-and-migration](../handbook/gateway-release-and-migration.md)). The maintainers try
every change on the gateways they use daily, so each merge waits for a release day. The instance
already loads, unsigned, whatever the operator places in its plugins directory, the pin winning
over the catalog's version of its id ([plugins-bundled-or-pinned-by-the-operator](plugins-bundled-or-pinned-by-the-operator.md)).

## Decision

A dev gateway is an ordinary instance whose image is built from main and whose plugins directory
holds every plugin of main that can be archived, written by one command of the repository; no
configuration key, code path or trust level of the gateway knows the word "dev". It receives main
and never a branch, and a start refused by a migration is settled by restoring the copy written
before it, never by editing the store. The operator's three daily gateways are dev gateways, the
dogfood, dalae and fiabilis-ai-dev, not one first (operator, P1015).

## Consequences

- Whoever merges on main runs code beside a dev gateway's master key and its stored credentials,
  with no catalog review, no signature and no administrator's choice in between: main's protection
  is that gateway's trust boundary (open question to the operator, P1016). dalae holds a client's
  data and credentials: that boundary guards them too.
- The catalog keeps releasing every plugin for every other instance: an official id pinned on a dev
  gateway takes nothing from the catalog, and the catalog's updates are not offered for a pin.
- An applied migration stays immutable on main as anywhere (a changed checksum stops the start); a
  migration merged and later rewritten costs each dev gateway a restore, and the restore loses
  what was written since the copy, a client's data on dalae.
- A plugin of main that fails its pin checks stops the dev gateway's start (exit 78), as any pin
  does: whoever restarts it waits on its healthcheck before the next one.

## Rejected alternatives

### A dev mode key in the gateway

A key that lifts the catalog and signature rules would put a second trust path in the image every
instance runs; the operator's plugins directory already is that path, decided per gateway.

### Faster releases (catalog, SDK and image per merge)

Each merge would still go through the catalog's build, the npm 2FA and a deploy per gateway, and
publish to every instance code meant for trial only.

### Branches on a dev gateway

A branch's migration renumbered or rewritten before it reaches main would stop the start at its
next deploy, and going back to main is a downgrade the store refuses.
