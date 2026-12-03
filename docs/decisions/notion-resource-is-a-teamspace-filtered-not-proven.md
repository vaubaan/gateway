---
title: A Notion resource is a teamspace or Private, and a call is kept inside it by a filter, not a proof
status: accepted
date: 2026-12-03
author: Renaud Pelissier (product owner), drafted with Claude
---

# A Notion resource is a teamspace or Private, and a call is kept inside it by a filter, not a proof

## Context

Signed in as a person, a Notion account reaches everything that person can open. Notion MCP lists
teamspaces (`notion-get-teams`) and the top of the person's Private section
(`notion-list-private-pages`), and its search takes a teamspace. But `notion-fetch` gives no
teamspace, no `visibility` despite its description, and a chain of parents that stops at the top
page and is sometimes empty, from a copy months old. A test on the operator's workspace on
2026-12-03 showed it: nothing proves which teamspace a page is in before a call.

## Decision

A Notion resource is one teamspace the person has joined, or "Private". A call goes ahead only when
Notion's own answers place its pages in a teamspace or in Private of the mission: the search
filtered by teamspace, the private page list, the chain of parents when Notion gives one. A page
Notion does not place, or places elsewhere, is refused. This is a
filter fed by Notion's search index, not a proof. The owner accepted it on 2026-12-03 (« go mcp,
si c'est eventually secure ça suffit je pense ») and wants no mechanism beyond what the filter
needs.

## Consequences

- Not guaranteed: a page moved out of a teamspace can still be reached until Notion's index
  follows; a page the index places wrongly is reached or refused wrongly. A flaw in the filter
  reaches everything the person can open, with no barrier at Notion behind it (threat model A49).
- Search results the filter does not place in the mission are dropped without being counted.
- The connect page and the mission page say that the agent acts as the person and that the
  teamspace limit is a filter.
- The ancestry walk of the internal connection (`plugins/notion/src/ancestry.ts`) goes with it.

## Rejected alternatives

### Prove the place of each page

Notion gives nothing to prove it with, whatever the token; waiting for it means no teamspace.

### One resource per top-level page, as before

Provable, but only with the internal connection, and the person picks pages instead of teamspaces.
