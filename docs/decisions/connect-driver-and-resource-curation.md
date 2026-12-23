---
title: Discovery merges into user-curated resources and never deletes them
status: accepted
date: 2026-10-13
---

# Discovery merges into user-curated resources and never deletes them

## Context

The spec makes the account's users the curators of its resources, while discovery keeps
reporting what the provider holds, some plugins give a service label themselves (Stripe
`test`/`live`), and missions name resources by row id.

## Decision

A discovery updates provider facts only (`metadata_json`); users' edits live in their own columns
(`owner_metadata_json`, edited name, `hidden`) and are never overwritten; a ref that disappears
upstream is marked `stale_since` and keeps its row id.

Amendment 2026-12-23: a discovery whose list is cut (a page limit of the service, the
plugin's `DiscoveredResources` with `truncated`) adds and updates what it lists but marks
nothing `stale_since`: a ref it misses may sit on a page it did not read.

## Consequences

- Mission selections survive upstream churn; stale rows accumulate (no purge yet).
- A user-editable scalar in metadata needs a plugin contract change (only lists of strings are
  editable today). Connect-flow rules: handbook [accounts](../handbook/accounts.md).

## Rejected alternatives

### Delete resources that disappear upstream

Cascades into `mission_resources`, silently narrows running missions, and loses the users' label
when the resource comes back.

### One metadata column, plugins told to preserve users' keys

Every plugin would re-implement the merge, and one bug would erase users' settings.

## Amendment 2026-11-14: a plugin may hide what the credential cannot act on

### Context

GitHub lists every public repository its user is related to, whatever the fine-grained token's
grant, and offers no way for a token to list its own repositories. A user whose token reaches one
repository saw dozens in the mission form, ticked by default, and unticked them by hand.

### Decision

`Resource.hiddenByDefault` (plugin SDK 0.9.1) is a provider fact: discovery stores it as `hidden`
while no user ever hid nor showed the resource. The users' choice is kept apart, as the edited
name is: `connection_resources.hidden_edited` (migration 0034) is set by every hide or show of a user,
and then discovery never changes `hidden`. Rows hidden before 0034 were a user's; visible ones
take the hint at their next discovery. A creating call's answer carries no hint and changes no mark.

### Consequences

- A resource a user showed stays shown across refreshes; one never touched follows the plugin
  both ways (hidden, then shown when the hint goes away).
- A hidden resource is left out of "every resource known", of future joins and of the mission
  form's default ticks; reach is still the stored lists, so a running mission keeps it.
- GitHub's rule and its trade-off (a granted public repository is hidden until shown): handbook
  [services/github](../handbook/services/github.md).

### Rejected alternatives

#### Apply the hint to new rows only

The connections that suffer today would keep every public repository listed.

#### Leave out what the plugin thinks unusable

A user could no longer select a granted public repository, nor see why it is missing.

## Amendment 2026-11-15: every account refreshes itself, hourly and on open

Every `active` account is refreshed once per `accounts.refresh_interval` (default one hour, `0`
off), each at its own slot of the interval (a stable hash of its id), one after the other, a
failure backing it off one, two, four then eight intervals. A page showing an account refreshed
more than 15 minutes ago asks for its refresh. The refresh also checks a pasted key again, and is
audited only when it changed something, in the name of `discovery`. Rejected: one fixed minute
for every account (a burst at every service at once); refreshing on every page view or before
each call (rate limits, no-op audit entries, latency on the execution path).

## Amendment 2026-11-26: a tool that reveals resources triggers the account's discovery

A plugin may declare `resourceRevealingTools`: after one succeeds, the host runs the account's
discovery off the request path, as after a creating tool, without adding anything to a mission.
A discovered item (a Supabase preview branch) is its own resource, judged on the ref the call
names, never resolved through a parent at call time. Rejected: rediscovering when a call names an
unknown ref (the host cannot tell it from a malformed argument); declaring the listing tool as
creating (what it returns would join the calling mission).
