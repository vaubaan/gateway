---
title: The operator deactivates a user — offboarding without the identity provider
status: accepted
date: 2026-10-13
---

# The operator deactivates a user — offboarding without the identity provider

## Context

The instance keeps no directory: the IdP decides who may sign in. A person removed at the IdP kept
a web session up to eight hours, every delegation a client renewed, and every mission they issued;
a person the IdP cannot remove quickly (shared tenant, outage, compromised account) could not be
stopped on the instance at all.

## Decision

An operator deactivates a user on the instance: the user row is marked `removed` with a
`sessions_ended_at` watermark, their group memberships and delegations end, and from that write
every authority check answers "holds nothing". A sign-in never changes the status; reactivation
restores the status only.

## Consequences

- Offboarding takes effect at the next request of every credential the user held, without the IdP.
- The user's missions and tokens are not touched (A3): they keep serving, reached by whoever is a
  user of all their accounts
  ([a-lost-account-is-lost-for-its-part-of-a-mission](a-lost-account-is-lost-for-its-part-of-a-mission.md)).
- Deactivation is never refused for the accounts the user holds: they stay a user of each, counted
  as none; an account left with no active user is without user, listed for an administrator, who
  gives it a user ([an-account-has-users-all-equals-and-without-user-is-derived](an-account-has-users-all-equals-and-without-user-is-derived.md)).
- Deactivation is partly irreversible (delegations and local groups do not return); a reactivated
  user is a user of their accounts again with nothing to restore. An operator cannot deactivate
  themselves.

## Rejected alternatives

### Rely on the IdP alone

Leaves sessions, delegations and missions running after offboarding.

### Refuse to deactivate the last active user of an account

Leaves a departing person able to act until someone else is found; the account is listed instead.

### Revoke the user's missions

A stored verdict where the product derives one; a reactivated user's missions would be lost.

### Delete the user's session rows

The session store cannot list by user; a watermark on the user row works for every implementation.

### Let the IdP reactivate at sign-in

Makes deactivation a no-op in the one case it exists for.
