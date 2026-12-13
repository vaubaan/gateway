---
title: A share gives the whole connection; there is no restricted share
status: accepted
date: 2026-12-07
author: Renaud Pelissier
---

# A share gives the whole connection; there is no restricted share

## Context

A share today carries an explicit list of risks, and the beneficiary may hand an agent at most
the union of what their shares list. Choosing that list repeats the mission's own permission
choice one level up. It costs the largest dialog of the console, and adds an orphan cause: a
mission is lost when a share under it is narrowed. Owners mean by sharing choosing who else may
use the connection; every narrowing worth having already happens in the mission.

## Decision

A share names an account and a beneficiary, nothing else. Through it the beneficiary may ground
missions on the connection's live catalog exactly as its owner does, and share it further and
revoke its shares as its owner does: holding an account is one level of rights, never two.
Reconnecting, transferring and deleting stay the owner's. Shares carry no risk list, and none is
stored. Authority narrows once, from the holder to the mission.

## Consequences

- A share has no restriction, no partial edit, no "narrowed" state and no "may re-share" flag.
  It is given or revoked, and it stands on its own: revoking the giver's share leaves the shares
  they made in place.
  `share_restrictions` and every reader of it go away.
- Holding a connection, as owner or through a share, grounds the same missions. Losing the share
  is the only share-related orphan cause (`access-withdrawn`).
- Existing restricted shares are widened to the whole connection by the migration that drops
  `share_restrictions`; no share is revoked, and no old form is kept or tolerated.
- To give someone less than a whole account, connect a narrower account (a scoped key, a test-mode
  key), or create the mission yourself. Never add a list to the share.
- This amends three ADRs: pivot-v4-to-v5-on-prem-mission-tokens ("shared as explicit risk lists"),
  orphaned-missions-and-ownerless-connections ("a share is narrowed under one"), and
  preset-everything-i-hold-expands-explicitly (withdrawn and deleted on 2026-12-13, when a mission
  came to pick labels). A mission, a token and the audit still never record "everything". A share no longer enumerates anything.

## Rejected alternatives

### Keep restricted shares (today's model)

They give fine-grained control, but it duplicates the mission. The owner must forecast which
risks someone else's future missions will need, and each later narrowing orphans missions.

### Keep the list, pre-filled with everything, as an option

It lowers the cost of the dialog but keeps the stored list, the union rule and the
narrowed-orphan cause, with all their code and tests.

### Revoke the restricted shares at migration

Only shares that were not already whole would end. The owner chose widening: nobody loses access
they had, and the owner can still revoke a share by hand.

### Keep sharing to the owner

Only the owner could share further. It made two levels of rights on one account, and a team
member who holds it had to find the owner to bring a colleague in. The operator chose one level.

### Revoke the shares a person made when theirs is revoked

A cascade would stop missions of people who did nothing, through a chain nobody sees on screen.
Each share is listed under "Who has access" with its giver, and is revoked on its own.

## Amendment 2026-12-13 (accepted): rights on the account's labels

Amended by [each-label-carries-its-rights-a-mission-picks-labels](each-label-carries-its-rights-a-mission-picks-labels.md).
The target of a share becomes an **owner** of the account in everything but reconnecting,
transferring and deleting: it edits the labels, rules and rights, names the validators, issues
missions and shares further. Holding an account is still one level, all or nothing.
