---
title: A lost account is lost for its part of a mission; no verdict ever stops a mission whole
status: accepted
date: 2026-12-18
author: Renaud Pelissier
---

# A lost account is lost for its part of a mission

## Context

A mission was `orphaned` as a whole when its creator was removed or no longer a user of one of its
accounts, and its accounts were lost "until the creator is a user again". Since a mission is
reached through its accounts and a token is a name
([a-mission-is-reached-through-its-accounts-and-a-token-is-a-name](a-mission-is-reached-through-its-accounts-and-a-token-is-a-name.md)),
the creator is information with no right (D4), and a token keeps working when the person who made
it leaves (A3). A whole-mission verdict about one person contradicts both.

## Decision

Each account a mission holds is a part of it, lost on its own and for good when that account is
revoked (`account-revoked`) or gone (`account-missing`). `MissionGrounds` derives the lost parts
at every read and stores nothing. The mission keeps serving through its other parts; a lost
part's labels left the mission, so a call that needs it is refused `resource-not-in-mission`, with
no resource allowed on that account (amended 2026-12-18, lot 6: `account-revoked` is a loss cause,
not a refusal code; spec §4.1). No mission is ever read `orphaned`: a
mission whose every part is lost stays `active`, and each of its calls is refused for its account.
Who reaches a mission plays no part in it.

## Consequences

- A user removed, deactivated or gone at the identity provider touches no mission and no token;
  they only stop reaching the missions that hold an account they no longer use.
- Stopping a mission is one act, `revoke`, by whoever reaches it; there is no "closing" of a
  mission left without access.
- A revocation writes one `mission-account-lost` entry per mission that lost a part, naming the
  human; the execution door writes no administrative entry.
- A lost part is never replaced and takes no new permission. It stays on the mission, its card red
  and folded, until a user who reaches the mission removes it in Edit mission (an ordinary edit,
  one version in the History); a restore never brings back a part already removed.
- `orphaned` stays in the `missions.status` CHECK and its triggers refuse it (no table rebuild);
  `mission-orphaned` and `mission-restored` stay readable as history, never written again.

## Rejected alternatives

### Keep `orphaned`, derived from the creator's authority

The creator would hold a right over everyone's mission: when they leave, a team's agents stop.

### Orphan the whole mission when every part is lost

A second state for what the refusals already say per account, and a mission nobody can revive.

### A stored status flipped back by sweeps

Two writers in two directions; any path without a sweep leaves the column wrong.
