---
title: An account has users, all equals; an account without user is derived, never stored
status: accepted
date: 2026-12-17
author: Renaud Pelissier
---

# An account has users, all equals; an account without user is derived, never stored

## Context

An account had one owner, a person or a group, and shares that gave the whole account to a person
or a group; reconnecting, transferring and disconnecting stayed the owner's, and an `unowned`
status was stored when an owner group emptied. The target model (A1, A2, invariant 5 of
[the-ideal-model-is-the-reference-target](the-ideal-model-is-the-reference-target.md)) wants one
level: every user of an account manages it, and no group gives anything.

## Decision

An account's users are one table of people (`account_users`, migration 0070), all equals: any
user reconnects, disconnects, sorts, adds and removes users. An account none of whose users is
active is "without user": read from that table and the users' status, never stored. The last
active user can neither leave nor be removed; deactivating a user is never refused, and only an
administrator gives a user to an account left without one.

## Consequences

- No owner, share, transfer or `unowned`: a check of who may act on an account is "is an active
  user of it" (`AccountUsersRepo.isUser`), and nothing else is read.
- A deactivated user keeps their row; reactivated, they are a user again with nothing to restore.
- The Vaubaan (`host`) account has exactly one user, its person (a store trigger holds it), and
  is never listed without user: deactivated, it waits for them.
- Groups hold nothing on accounts or missions; a group membership never orphans or restores one.

## Rejected alternatives

### Keep an owner beside equal users

Two levels again: reconnecting, disconnecting and naming validators would stay one person's, and
a departing owner would still need a transfer.

### Store "without user" as a status

A second writer of the same fact: every path that adds, removes, deactivates or reactivates would
have to set and clear it, as `markOwnerlessUnowned` did, and an instance-wide sweep marked
accounts that owed nothing to the act.
