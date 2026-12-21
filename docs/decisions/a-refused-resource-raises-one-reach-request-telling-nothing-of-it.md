---
title: A refused resource raises one reach request, which tells the agent nothing of the resource
status: accepted
date: 2026-12-21
author: Renaud Pelissier
---

# A refused resource raises one reach request, which tells the agent nothing of the resource

## Context

A plugin splits a call against every resource of its account. Any difference between the answers
to a resource in a label the mission does not hold, in Unsorted, on an account it does not hold, or
listed nowhere tells the agent whether it exists and where; the refusal is already one.

## Decision

A call refused on a resource the mission does not reach raises one "reach this resource", in all
four cases, carrying only the type and ref the agent gave and the account it named, if any. It belongs to the mission: the users of every
account of the service in the mission answer it, and the mission's creator always may. The gateway
looks for the resource when one of them opens it, on that person's own accounts of the service
only, never when the request is raised; the agent reads only pending, granted or refused.

## Consequences

- The screen shows the label to add or Unsorted to sort, with grant; a resource the mission already
  reaches reads "already reached by this mission": a yes writes nothing and marks it granted, with
  a rediscovery of the person's own accounts aside (created since, never listed); and otherwise
  "not found on your accounts", refuse alone, whether the resource does not exist or sits on an
  account the person does not use. A resource of the instance itself reads "a resource of this
  instance: it cannot be granted", refuse alone. The first answer settles it.
- The search goes to the account the agent named alone; otherwise to the person's accounts the
  mission holds first, so a resource it reaches never reads as a label to add elsewhere; several
  other accounts listing it are each offered, none picked, and the yes names the one picked,
  which the gateway checks against its own search.
- "Sort this resource", `resource-unsorted` and "add this label" (but for the root of an account the
  mission holds) are gone; a yes to "reach this resource" sorts the resource or adds its label.
- Never closed for want of a find, nor as moot by an edit of the mission (moot stays for the root's
  "add this label"); same cap, counted when raised, and expiry; reused for the same type, ref and
  account.
- No answer names an account the agent did not name. `account-ambiguous` answers only a call naming
  nothing, "held by another account" only a resource the mission reaches. A mission holding no
  account of the service is told so, whatever the call names, and nothing is asked.
- Exception: a resource this mission created, before discovery reads it, says so and asks nothing;
  one created by another mission or outside the gateway gets the common answer.
- `vaubaan__request` shows it as pending, granted or refused (expired reads refused) with its
  expiry, nothing else; the other sorts keep their view.

## Rejected alternatives

### Keep two sorts raised at the refusal

"Add this label" and "sort this resource" each named what the gateway had found. Their sort, and
whether one was raised at all, told the agent that the resource exists and where it sits.

### Tell the person the resource is on an account they do not use

A person would learn what an account they are not a user of holds.

### A request the creator alone answers, for a mission with no account of the service

It needs the type and the ref without reading any account; parts() is not sure to give them
without one on every plugin.

### Refuse at once a request for a resource no one lists

It spares a screen with nothing to grant, but the delay of the answer gives the case away.
