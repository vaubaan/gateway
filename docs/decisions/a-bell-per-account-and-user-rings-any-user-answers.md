---
title: A bell per account and user decides who is rung; any user of the account answers
status: accepted
date: 2026-12-18
author: Renaud Pelissier
---

# A bell per account and user decides who is rung; any user of the account answers

## Context

An account's requests went to its validators: every owner, or the ones they named. Naming them did
two things at once, deciding who was interrupted and who was allowed to answer, so a user who
only wanted quiet lost the right to say yes. The target model (invariants 5 and 7, ADR
[the-ideal-model-is-the-reference-target](the-ideal-model-is-the-reference-target.md)) keeps the
first and drops the second.

## Decision

Each user of an account has a bell on it, on or off. A request rings the users whose bell is on;
any user of the account answers it, rung or not. An account always keeps one bell on: a user
cannot turn off the last one, and when the only user with a bell on leaves, the bell turns on for
every user who remains.

## Consequences

- No validator, and no list of who may answer: an answer is checked by "is an active user of the
  account now", the one predicate of [lot 2](an-account-has-users-all-equals-and-without-user-is-derived.md).
- A bell is a row per (account, user), written only by that user's own switch and by the
  departure rule; deactivating a user is never refused for it (D10).
- What rings (`notifications/dispatch.ts`) reads the bells at sending time; a request already
  rung is not rung again when a bell turns on.
- The upgrade lights the bell of everyone notified before it: the validators named, or every user
  when none was named.

## Rejected alternatives

### Keep validators, renamed

Who may answer stays narrower than who uses the account: a second level of user, against A1.

### One bell per person, for all their accounts

A user who watches production wants quiet on a sandbox; the account is the unit people judge.
