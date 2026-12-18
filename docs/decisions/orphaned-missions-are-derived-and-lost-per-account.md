---
title: Orphaned missions are derived on every read and lost per connection; nothing is stored, nothing widens
status: accepted
date: 2026-10-13
---

# Orphaned missions are derived on every read and lost per connection

## Context

Authority is recomputed from who uses each account now, never from a snapshot (spec §10). A stored, final
`orphaned` turned transient losses into permanent outages: an IdP omitting one group at one sign-in
(Entra ID's overage above 200 groups) closed missions for good, with new tokens and budgets from
zero for every project holding them. Orphaning a whole mission for one revoked connection stopped
the untouched accounts too.

## Decision

`orphaned` is computed on every read and stored nowhere (`MissionGrounds`): a mission is orphaned
when its creator is removed or no longer covers it. Each connection is a part of the mission, lost
on its own (`connection-revoked`, `connection-missing` final; `access-withdrawn` until its creator is a
user of the account again); the mission is orphaned as a whole only when every part is lost.
An account left without user is derived the same way, never stored
([an-account-has-users-all-equals-and-without-user-is-derived](an-account-has-users-all-equals-and-without-user-is-derived.md)).

## Consequences

- Every reader of a mission goes through `MissionGrounds`; a structural test fails on a new file
  loading a mission record until it is classified, and triggers refuse `orphaned` in the column.
- When the authority comes back, everything is back: same token, session, counters, open requests.
- A call needing a lost part is refused `connection-revoked`; its tools leave `tools/list`.
- Nothing widens: a lost part is never replaced and takes no new permission. Human acts that orphan
  or restore are audited naming the human; the execution door writes no administrative entry.

## Rejected alternatives

### A stored, final `orphaned`

Turns a transient loss into a permanent outage for every project holding the token.

### A stored status flipped back by sweeps

Two writers in two directions; any path without a sweep leaves the column wrong.

### Orphan the whole mission for one revoked connection

Seen in production: four accounts stopped for a change on a fifth.

### A grace period before a lost authority refuses calls

Runs on an authority just withdrawn.

## Amendment 2026-11-16: a lost part stays on the mission until its creator removes it

The owner wants the lost account where it belongs, not above the page. A lost part is never
removed nor hidden by the gateway, at any age: it stays on the mission, its card red and folded to
one line, until the creator presses "Remove from mission" in Edit mission, an ordinary edit (creator
only, one version in the History). A restore never judges a lost part: one the mission carries is
kept as it stands, whatever the version holds of it; one already removed is left out, never
brought back. Its creator is notified when another person's act lost it, as for an orphaned
mission. Rejected: a banner above the mission (the page said it twice and the edit hid the
account, so it could not be removed); removing a lost part after seven days (a withdrawn access
that comes back would find nothing to serve); a restore that drops it (a removal the creator did
not choose).
