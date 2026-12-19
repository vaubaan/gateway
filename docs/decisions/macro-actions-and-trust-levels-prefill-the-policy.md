---
title: Templates write a label's rights from each action's row; nothing stores the template
status: accepted
date: 2026-12-19
author: Renaud Pelissier
---

# Templates write a label's rights from each action's row; nothing stores the template

## Context

From 2026-10-30 a creator ticked a connector's **macro-actions** (3 to 6 groups of catalog risks,
plus "Anything else") and set each to a **trust level**; from 2026-12-13 a user of the account did
the same on a label. The label then kept the trust level per macro-action to redraw its form, and
trust-raise proposals were offered. The target has neither groups nor a stored level
([gateway-risk-model](../spec/gateway-risk-model.md) §4.6): a label's rights are its explicit lines
`action → (limit, period, ask)`, and a user filling them wants them at once, in the service's words.

## Decision

Each action of a plugin has a **row**, read from its five facts by a decision tree whose first
answering branch decides: irreversible → 4 "Cannot be repaired"; costly to undo or unbounded cost →
3 "Repairable, at a price"; secret or personal data, whole account or bulk, moderate cost, or public
→ 2 "Worth a look"; else 1 "Harmless". That branch is the action's **reason**. Three **templates**,
Careful, Trusting and Autonomous, picked for a label or for one action on it, write ask (or no
right) from the row and the limit as the action's default limit ×1, ×3 or ×10. The written lines are
shown before they are saved and edited one by one.

## Consequences

- A template is never stored: no label, mission or token says which one wrote its rights, and
  nothing proposes to raise one. A label's rights are the only state.
- No group sits between a plugin's actions and a label: macro-actions, their base budget and
  "Anything else" go with SDK 5 ([fallback-risk-only-when-uncategorized](fallback-risk-only-when-uncategorized.md)).
- A plugin's default limits come from its use cases on its demo data (spec §4.6); the row only
  shrinks the headroom.
- The interface prints the row's name and, quietly, the reason; no severity word exists. The facts
  stay the author's method, shown behind "why?".

## Rejected alternatives

### Persona presets, or macro-actions kept as the unit a user ticks

An opaque bundle per persona, or a coarser vocabulary between actions and label every screen explains.

### The six-axis severity sum, or a hand-filled table of asks per action

The sum compensates (a free, single-item force-push scored low) and gates badly; a table is about a
hundred cells per plugin, kept consistent by nobody.

### The template in the token, resolved at call time

A plugin update would widen a label nobody re-read; the rights stay explicit lines.

## History

2026-10-31 "cran"/"palier" renamed; 2026-11-13 the decision tree over five facts replaced the tier
rule; 2026-12-13 rights moved to the labels; 2026-12-19 macro-actions and stored levels removed.
