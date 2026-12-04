---
title: A Drive folder named by the owner is a resource, and every call is proven under it by its parents
status: proposed
date: 2026-12-04
author: Renaud Pelissier (product owner), drafted with Claude
---

# A Drive folder named by the owner is a resource, and every call is proven under it by its parents

## Context

A Google Drive or OneDrive account reaches everything the person can open, and its one resource
was the whole drive: the owner could give a mission all of it or nothing. Neither Google nor
Microsoft offers a per-folder grant an agent can use (`drive.file` sees only what a picker opened;
Graph's selected-item permissions need an administrator). But both answer an item's parents, one
request per level, so a folder can be proven, which risk model §7.3 requires.

## Decision

The account setting `folders` names folders by link or id; discovery turns each into a resource
whose ref is the drive's ref plus the folder id, and while the setting names one, the whole drive is
no longer a resource. Before anything leaves, `execute` walks the parents of every item a call
names, again on every call, until it meets the resource's folder, and refuses an item whose chain
breaks, forks or ends elsewhere; search results are proven the same way and the others dropped.

## Consequences

- A setting may now shape discovery: saving an account's settings runs its discovery, and the
  plugin also reads the setting at call time, refusing a folder (or the whole drive) the setting no
  longer allows before the refresh has staled it (amends account-settings-live-outside-the-key).
- No id is trusted from its source: a shortcut is never followed, its target is proven like any
  id; `root` is reached only through the whole-drive resource.
- A call costs one request per level between the item and the folder (memo within the call only,
  nothing across calls); a chain deeper than the plugin's bound is refused.
- Classification is unchanged: the slices name the resource ref, folder or whole drive alike.

## Rejected alternatives

### A filter, as for Notion

Matching names or paths after the fact is what §7.3 admits only by exception; Drive and Graph give
the parents, so the proof costs requests, not certainty.

### Folders chosen per mission, the drive staying the account's resource

The owner limits the account once and every mission inherits it; a mission-level list would let a
mission's creator reach what the owner meant to keep out.
