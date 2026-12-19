---
title: The gateway is a single-tenant on-prem image with shared identities and mission tokens bounded by the labels' rights
status: accepted
date: 2026-10-12
author: Renaud Pelissier
---

# The gateway is a single-tenant on-prem image with mission tokens bounded by the labels' rights

## Context

v4 was a multi-tenant SaaS gateway whose classification of calls held. But a company will not hand its cloud
credentials to a third-party SaaS; a token was issued for a person and bounded in kind but not in
quantity (a looping agent could make 10 000 legitimate writes in a minute); the identity model was
flat (one owner, every member with full rights); and plugins cannot be tested against the real
services.

## Decision

One instance is one company: a Docker image (one Node process, SQLite on a volume, secrets sealed
under an instance master key), people signing in through the company's IdP, connections owned by
users (now: accounts with equal users, each holding the whole account). Agents act with mission
tokens: a named goal that holds labels of those accounts, whose rights give each action a limit per
period and an ask; anything beyond is one request answered by any user of the account. (In 2026-10
the token carried accepted risks, each with a quota, a rate and a gate, answered by its creator.) Apache-2.0, in English.
Amended by [an-account-has-users-all-equals-and-without-user-is-derived](an-account-has-users-all-equals-and-without-user-is-derived.md) (2026-12-17): an account has users, all equals; no share.

## Consequences

- No machine-to-machine delegation: no sub-mission, no child token; extra authority always comes
  from a human.
- Three credentials never cross: the mission token (execution door), the delegated token
  (management door), the human session (interface).
- One process, one SQLite writer: no shared rate limit across replicas, high availability out of
  scope.
- Plugins are validated by unit tests on the classifier and opt-in telemetry, never by tests
  against the real services.

## Rejected alternatives

### Stay SaaS with "bring your own IdP"

The cloud tokens would still live at a third party.

### Postgres instead of SQLite

One more service to run on a VPS or a workstation; re-evaluated if high availability is asked for.

### One global limit per mission

A hundred reads would empty the right to write.

### Sub-missions and child tokens

The orchestrator and its sub-agents present the same mission and draw on the same counters.

### AGPL-3.0

Network copyleft slows adoption where company policy forbids it, for a protection against
re-hosting not worth that cost.
