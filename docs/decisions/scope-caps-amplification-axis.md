---
title: Amplitude is a right's limit; a plugin declares only a rate ceiling per action, which the gateway enforces
status: accepted
date: 2026-12-19
author: Renaud Pelissier
---

# Amplitude is a right's limit; a plugin declares only a rate ceiling per action, which the gateway enforces

## Context

An action says what kind of thing a call does, not how much of it: the same read takes seven days of
mail or five years. Up to SDK 5 a catalog entry carried `caps` (soft bounds a mission could only
tighten) and `infra_limits` (hard ceilings), and a mission's risks a quota and a rate. Only
`infra_limits.calls_per_minute_max` was ever enforced; the rest was declared and believed. The
target keeps one counted limit, on the label's right, and one ceiling, the plugin's
([gateway-risk-model](../spec/gateway-risk-model.md) §4bis; D2, D11).

## Decision

A right's **limit** (a count per period, on the mission's counters) is the only amplitude a user sets.
A plugin may declare, per action in `actions.yaml`, a **rate ceiling** (calls per window) protecting
the service's API: the gateway enforces it per service, account and action before any request is
raised, answers `rate-limited` with `retry_after_seconds` over it, and counts nothing. No other
limit is declared by a plugin, and no right carries a rate.

## Consequences

- `caps`, `infra_limits`, `ENFORCED_CAP_KEYS` and a mission's rate leave the contract with SDK 5;
  per-call size and time window are bounded by the right's limit, its ask and the plugin's own split
  (a bulk call is a bulk action, spec §3.1).
- A ceiling is shared by every mission on the account: one agent may spend it for the others, as the
  service's own quota would.
- A plugin that wants another bound enforces it in its `parts` or `execute` (a refused argument is
  `call-declined`), where the test kit sees it.

## Rejected alternatives

### A rate on each right, beside the limit

Two numbers a user must size for one action; the limit per period already bounds what an agent
does, and the API's protection is not the user's to set.

### Keep unenforced declarations as advisory

A reader of a declaration does not read the handbook; an unenforced bound is believed.

### A seventh fact `amplitude`

The facts sort actions into rows; a quantity enforced at the call is not a fact about the action.
