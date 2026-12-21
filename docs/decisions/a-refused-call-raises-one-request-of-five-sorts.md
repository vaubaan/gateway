---
title: A refused call raises one request, of one of five sorts, followed with one tool
status: accepted
date: 2026-12-18
author: Renaud Pelissier
---

# A refused call raises one request, of one of five sorts, followed with one tool

## Context

An agent asked for more five ways: a claim opened by an exhausted budget, an approval request
opened by a gate, a permission request it opened itself with a refusal's reference, a request for
one more account, and a placement a rule held for a yes. Each had its table, its tool, its page and
its own idea of who answers. The target model (spec §3.3 bis–§3.6, ADR
[the-ideal-model-is-the-reference-target](the-ideal-model-is-the-reference-target.md)) has one
request, and the condition that failed decides what it asks.

## Decision

A refused call raises at most one request, with the refusal, whose sort follows from the first
condition that failed: reach this resource, grant this action, reset the counter, approve this
call. The agent never chooses the sort and never opens a request: it follows the one its refusal
carries with a single tool, `vaubaan__request` (read, add a reason, wait). Any user of the account
of the failed part answers (of the service's accounts in the mission, for a resource); one answer
settles it; the lit bells ring. Reaching a resource, which a yes does by sorting it or adding its
label, is amended by
[a-refused-resource-raises-one-reach-request-telling-nothing-of-it](a-refused-resource-raises-one-reach-request-telling-nothing-of-it.md).

## Consequences

- `requests.sort` replaces `kind`, `label_id` and `service`; `permission_refusals` (a reference
  kept 15 minutes for a later ask), `resource_holds` and the claim's options go. The arguments of
  an "approve this call" are sealed on the request at the refusal, as before.
- Asking costs the agent nothing, so the inbox is bounded by the gateway: an open request of the
  same mission, sort and subject is reused, and at most ten new ones of the first two sorts per
  mission per rolling 24 hours; past that the refusal says no request was raised.
- A grant is a lasting change made by a user (a rule, a label in the mission, a right on the label,
  a counter reset) or one approval of one call; never something that outlives its request.
- Four refusal codes raise a request, one per condition, with no alias (`resource-unsorted` is no
  longer answered); the other answers (`rate-limited`,
  `account-ambiguous`, `tool-unavailable`, `call-declined`, …) raise no request.
- A label of an account the mission does not hold is asked for by calling on its resource through
  an account of its service the mission holds; adding
  it brings its account. No request names a service.

## Rejected alternatives

### Keep the deliberate ask of a missing permission

It kept exploration out of the inbox, at the cost of a second path, a reference to keep and a tool
the agent had to know. The cap and the reuse bound the inbox as well.

### One tool per sort

The agent would choose, and could choose wrong; the condition already says what is missing.
