---
title: An action may always ask, whatever the trust template
status: accepted
date: 2026-12-25
author: Renaud Pelissier (product owner), drafted with Claude
---

# An action may always ask, whatever the trust template

## Context

A trust template (Careful, Trusting, Autonomous) writes each action's gate and limit from its
facts, so under Trusting or Autonomous a costly action passes without a yes. Some actions do
damage no limit makes good: a write into a repository's protected branch (P934) reaches what
the owner protects at GitHub. The owner must be asked for those whatever template a label
started from, and a plugin is the one that knows which they are.

## Decision

An action may declare `always_asks: true` in its `actions.yaml`. Every template then writes it
asked, at the Careful limit; a user may still change that one right by hand on the label.

## Consequences

- `always_asks` is for an action whose damage cannot be undone or reaches what the owner
  protects outside Vaubaan; the catalog review refuses it on an action a limit already bounds.
- The policy engine, the gateway catalog and the plugin page read it; a template never
  overrides it.
- A plugin that sets it on an existing action bumps its major version: grants written later ask
  where they did not.

## Rejected alternatives

### A per-label setting in the gateway

The owner would mark the protected label "always ask" by hand. Rejected: the plugin knows which
actions are irreversible, and a hand setting is forgotten on the next account.

### Raising the action's facts until every template asks

Rejected: it would lie about the facts the waiting page and the catalog show, and a later
template change could still let it pass.
