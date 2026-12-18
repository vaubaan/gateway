---
title: A mission is reached through its accounts; a token is a name and a mission
status: accepted
date: 2026-12-18
author: Renaud Pelissier
---

# A mission is reached through its accounts; a token is a name and a mission

## Context

A mission had a creator, members the creator invited, and one token per holder: a `member` token
tied to a person, or a `named` one. Who may see, edit or revoke a mission was a second list beside
the accounts, a member's token died with their access, and only the creator losing authority
orphaned the mission. The target model (A3, ADR
[the-ideal-model-is-the-reference-target](the-ideal-model-is-the-reference-target.md)) wants one
user level, read from the accounts.

## Decision

A user reaches a mission when they are a user of every account its labels come from: they see it,
edit it, make and revoke its tokens and revoke it. Reaching is derived at every read, never stored;
a mission holding no account is reached by its creator only. Nobody reaching a mission stops
nothing: no mission is ever orphaned, its accounts are lost only for their part
([a-lost-account-is-lost-for-its-part-of-a-mission](a-lost-account-is-lost-for-its-part-of-a-mission.md)).
A token is a name, a mission and an optional expiry; it keeps working when the user who made it
loses access.

## Consequences

- No `mission_members` and no token kind or holder: the creator is a fact of the audit, with no
  right (D4).
- A user who misses one account sees the mission greyed out with the accounts they miss; nothing
  is asked of anyone to reach it.
- Every token of a mission draws on the mission's one counter; every audit entry names the token
  from the authenticated context, never from the caller.
- A token is stopped by a user who reaches the mission, by its expiry, or with its mission; never
  because a person left.

## Rejected alternatives

### Keep members beside the accounts

Two lists to keep in step: a member who is not a user of the accounts holds through the creator
what nobody gave them, and a creator who leaves takes everyone's mission down.

### Keep a token tied to the person who made it

A CI runner's key would stop the day its maker leaves the company; the mission, not the person,
is what the key stands for.
