---
title: A created resource lands where the rules place its name, read by the plugin from the creating call, before the call goes out
status: accepted
date: 2026-12-19
author: Renaud Pelissier
---

# A created resource lands where the rules place its name, read by the plugin from the creating call, before the call goes out

## Context

From 2026-10-24 what a mission created joined its own list of resources (`source = 'created'`),
read from the answer by `createdResources`. Since 2026-12-13 a mission holds labels, not resources:
a created resource belongs wherever the account's rules put it, and an agent that creates `foo`
where the mission cannot reach it should know before, not at its next call
([gateway-risk-model](../spec/gateway-risk-model.md) §3.1, §8; intent "Create a resource where the
rules place it").

## Decision

A creating call is an action on the parent's type; its `parts` answer also gives `creates`: the
type, parent and name of what it makes, from the same reading of the call. Before sending, the
gateway runs that name through the rules of the new type: in a label the mission holds, the call
goes and the resource is reached at once with that label's rights; in another label or in
Unsorted, the call is answered with a warning that the mission will lose reach of it, and resending
it with the explicit confirmation flag creates it, nobody asked. A name the plugin cannot read is a
name the service picks: the resource is placed by the rules once `createdResources` reads it from
the answer.

## Consequences

- The confirmation grants nothing: the creating action stays under its parent label's right, limit
  and ask, confirmed or not. No sandbox or welcome label exists.
- Any resource the gateway first meets in a call, created or named, is written to the account's
  resources at that call, placed by the rules on the call's fields; one in Unsorted then raises its
  "sort this resource" request like any other, and closes moot like any other.
- The host keeps the one write path: plugins never write rows; discovery after a creating call still
  runs off the request path, and does not stale a row first seen less than 15 minutes ago.

## Rejected alternatives

### Read the name from the answer only

The agent learns after the fact that it cannot reach what it made, and the creation already ran.

### A second hook to read the name

Two readings of one call can disagree; `creates` comes from the reading that gives the parts.

### Ask a user before creating outside the mission

Nothing is widened by the creation itself; the next call on the resource raises the request.

## History

- 2026-10-24: created resources joined the mission's list, read from the answer.
- 2026-12-13: rights on the account's labels; created resources placed by the rules, with a warning.
- 2026-12-19: the name from `creates` before the call (SDK 6); first-met resources written at the call.
