---
title: No fallback — a call the plugin splits into no declared part is declined, never sent to a catch-all action
status: accepted
date: 2026-12-19
author: Renaud Pelissier
---

# No fallback — a call the plugin splits into no declared part is declined, never sent to a catch-all action

## Context

Up to SDK 5, every catalog declared one fallback entry, `<service>.uncategorized-*`, flagged
`fallback: true` and touched only when no other entry matched a slice (decided 2026-10-13, in this
file until 2026-12-19). It made a missing catalog entry visible in the audit, and a user could accept
it by hand or tick "Anything else". Accepting it still meant "any call nobody described", on a
resource nobody chose. The target has no catch-all
([gateway-risk-model](../spec/gateway-risk-model.md) §4.3): every part names an action declared on
its resource's type.

## Decision

The gateway decides a call on its parts only. A call the plugin answers with no part at all, or
declines itself, is refused `call-declined` (spec §8), with the plugin's reason or, with no part,
as a gap of the plugin. No action is a fallback, no label right can hold one, and no template or
screen offers "Anything else".

## Consequences

- A call that may touch what the plugin cannot name is split failing closed (spec §3.1): a part on
  every resource it could touch, or the matching action on their parent; never no part.
- The test kit fails a plugin when one of its samples or use-case calls splits into no part
  (`partsCoverageIssues`), so the gap shows at build, not in a refusal at a user's call.
- The 5.x evaluator's special case and the catalog flag stay in the 5.x code until it is removed
  (lot 7, last step); the gateway no longer reads them once it decides on parts.

## Rejected alternatives

### A fallback action per resource type

Still a right on "anything else" for that type: a user granting it grants calls no one described,
and a missing action never shows.

### Keep the 5.x fallback beside parts

Two readings of a call, and the catch-all would stay the easiest right to grant.
