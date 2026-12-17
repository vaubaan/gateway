---
title: The ideal model is the reference target for the gateway and its plugins
status: accepted
date: 2026-12-16
author: Renaud Pelissier
---

# The ideal model is the reference target for the gateway and its plugins

## Context

The model as built grew by increments: four roles for a person, six ways to ask for more, three
meanings of "label", a stored trust level, root unlike the other labels. Reviewing it found ten
places where its parts do not compose. The owner then had the model redrawn from scratch, with
only what it needs, and asked to keep that drawing as the pure model of reference.

## Decision

The target is the ideal model drawn in
[research: Vaubaan — the ideal model](../research/2026-12-16-ideal-model.html); this ADR states it,
the page illustrates it. Every change to the model moves towards it, in its words:

- **Twelve words.** User, plugin, resource type, action, account, resource, label, rule, right,
  mission, token, request. A plugin declares a tree of resource types from root (the account
  itself), each with its actions; a call splits into parts, one resource and one action each
  (a part is derived, not a word). A right is an
  action with a limit per period and `ask`. A mission is a set of labels from mixed accounts; a
  token is a name and a mission. Every type has a built-in label, Unsorted, with no rights.
- **One decision.** A call passes when every part lands in a label of the mission that holds its
  action, under the mission's own counter, approved when the right asks.
- **Ten invariants.** (1) Every resource is in exactly one label of its type. (2) A label holds one
  type. (3) Unsorted carries no rights. (4) A mission carries no rights; a limit is an allowance
  per mission. (5) An account has at least one user and one user whose bell is on. (6) A refusal
  raises at most one request, its sort following from the failed condition. (7) Any user of the
  account answers it. (8) The service sees the account's key, never the token or the user. (9)
  Every call leaves exactly one audit record. (10) A plugin knows nothing of users, labels,
  missions or tokens.
- **Confirmed assumptions.** (A1) Every user of an account manages it. (A2) No groups. (A3) A
  token belongs to its mission and outlives its maker. (A4) Where a key comes from is outside the
  model. (A5) Administering the instance is outside the model.

## Consequences

- One user level: a user reaches a mission when they are a user of every account its labels come
  from. No owner, creator, member or validator role, and no invitation to a mission.
- A new intent, spec section or ADR uses these twelve words; a word of the model as built (holding,
  slice, gate, quota, trust level, "no label", validator) appears only to say what it becomes.
- Until the code reaches the target, the ADRs describing the model as built stay in force for the
  code; each is rewritten or deleted when the code it governs moves.
- A limit is derived from a plugin's documented use cases, run on its demo data: a busy day's
  call volume plus headroom that shrinks as the action gets harder to undo.
- Changing a word, an invariant or an assumption takes an update of this ADR and of the page.

## Rejected alternatives

### Repair the model as built, break by break

The first review offered two or three options per break. Settling them one at a time kept every
old word and role, and each answer had to fit the others; drawing the whole target first made the
answers to the ten breaks consistent.
