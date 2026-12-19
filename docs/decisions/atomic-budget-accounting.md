---
title: A limit is durable counters decided and incremented in one store transaction; only a granted reset gives room back
status: accepted
date: 2026-10-13
---

# A limit is durable counters decided and incremented in one store transaction; only a granted reset gives room back

## Context

Spec §6 requires the limit's decision and its increment to be one operation (two concurrent calls
on the last credit: one allow, one refusal), and §3.3 forbids a restart forgetting a consumed
credit. The audit is the truth of what happened and the counters of what is left, held together
by the structural check that they agree. A granted "reset the counter" (spec §3.4) must give room
back without editing the label's rights.

## Decision

Limit state is the mission log's counters, one per mission, label, action and period
(`mission_log_counters`), read, decided and incremented inside one `BEGIN IMMEDIATE` transaction;
the credit is consumed at decision time, before the upstream call, and never refunded. Periods roll
over on read from `(anchor, length, now)`; only the plugin's rate ceiling keeps windows in memory. A granted "reset the
counter" sets that one counter of the mission to zero for the current period (no amount to choose)
and records the credit on its mission log event, so the check is `counted + credited == audited`.

## Consequences

- Every allowed call costs one write transaction; a hosted deployment swaps the ceiling's windows
  (Redis) and the store, nothing else.
- A call counts once per label and action its parts touch (spec gateway-risk-model §3.3, §10); a
  refusal on any part refuses the whole call before any increment. The limit is checked before the ask, so nobody is asked to
  approve a call the limit would refuse; the plugin's rate ceiling answers `rate-limited`, outside
  the decision, and counts nothing.
- A reset never touches the label's rights and never grants anything on a line it does not name;
  purging `events` mid-period breaks the structural check.
- `consumed` is not the count of allowed calls: read the audit, or add the events' credits.

## Rejected alternatives

### In-memory counters with periodic flush

A crash between flushes forgets credits, which spec §3.3 forbids.

### Refund the credit on upstream failure

Needs the provider's side effect to be known, breaks counters-vs-audit, and lets an agent burn an
spent limit on failing calls.

### Reserve-then-confirm, or a scheduled rollover job

Two calls on the last credit would both pass; a job can be late, and a reset destroys past
periods.

### A per-period extension table, counters monotonic

Allows any amount but needs a migration and changes every reader of `quota - consumed`; a negative
counter is forbidden by the `CHECK` and unreadable.

### A reset that zeroes every action of the period

Granting one request would reopen actions nobody was asked about, while their own requests wait.
