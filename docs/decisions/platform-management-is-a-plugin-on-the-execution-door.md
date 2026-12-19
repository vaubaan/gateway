---
title: The gateway's own management tools are a plugin on the execution door; the OAuth authorization server and delegations are retired
status: accepted
date: 2026-11-14
author: Renaud Pelissier
---

# The gateway's own management tools are a plugin on the execution door; the OAuth authorization server and delegations are retired

## Context

Agents prepared missions through a second MCP door, `/mcp/manage`, with its own credential (an
OAuth delegation issued by the instance), its own consent page, a Settings page ("Connected apps")
and no declared actions: what an agent could do there was written nowhere a person could compare with
the other services. Everything else an agent does follows one circuit: an account, a mission with
explicit permissions and limits, the execution door, the audit and the Reference.

## Decision

The gateway's own management surface is a provider plugin, `vaubaan`, with resource types, actions
and a Reference page like every service (SDK 6; a risk catalog and macro-actions until then). A person connects "Vaubaan" in
one click (a host-held account with no secret, whose one user is that person, who never adds another), issues a
mission on it, and an agent calls the `vaubaan__*` tools on `/mcp` with a mission token. The
plugin's `execute` is composed by the host from the same mission-service ports the former door
held, never through the SDK. `/mcp/manage`, the authorization server, client registrations and
delegations are removed. A mission acts only on the missions it prepared: one holding a `vaubaan`
account renames, edits, rotates and revokes those, and refuses any other mission of its user —
itself, the user's own, a sibling platform mission, another mission's — with
`mission-not-issued-here` (`self-not-allowed` for itself). A mission it prepares never carries a
`vaubaan` account, so it prepares none in turn; revoking it stops it alone.

## Consequences

- Spec §6 keeps two credentials: the mission token opens `/mcp` and git, the human session the
  interface. "An executor cannot modify its mission" survives as the rule above, checked in the
  host ports at every call against the stored `issued_by_mission_id`, whatever the selection says,
  like `isSelfResource`. No mission has an end (amendment 2026-12-18 below), so none outlives
  another.
- The host's tools share the prefix `vaubaan__`: `request` stays host-owned, routed by
  exact name before the registry, and the registry refuses a plugin tool whose name a host tool holds.
- The SDK gains one credential kind, `host`: no fields, no paste, no verify; only the host creates
  such an account, and a plugin declaring it loads only when the host composes it (bundled, never pinned).
- A mission prepared by an agent names the issuing mission where the delegated client was named:
  its audit entries and the Missions list.
- Missions issued by delegations keep working; the delegation and OAuth tables are dropped by
  migration, their configuration keys are ignored with a warning, and the Connected apps page goes.

## Rejected alternatives

### Keep the management door beside the plugin

Two circuits for one authority: two docs, two revocation paths, and still no actions page on one of them.

### The plugin loops back to `/mcp/manage` over HTTP with a token the host mints per call

Keeps the whole delegation machinery alive only to call the same process.

### A management plugin through the public SDK, handed a mission service

Breaks the plugin contract (a plugin knows neither the mission nor its counters) and `hard-deny.test.ts`; any third-party plugin could then ask for the same port.

### Rename to "Platform MCP" and document its actions by hand

The one Reference page whose source would not be a plugin's declaration.

## Amendment 2026-11-16: missions are renamed and edited from a mission

### Context

The plugin copied the seven tools of the retired door, which predated mission edit after issuance
([mission-editable-after-issuance](mission-editable-after-issuance.md), 2026-10-26). The absence of
an edit was inherited, not decided: an agent could issue, rotate and revoke a mission, but had to
revoke and reissue it (a new key handed over by a person) to change a name or a permission.

### Decision

Two tools join: `vaubaan__rename_mission` (action `vaubaan.mission-rename`, row 1) and
`vaubaan__edit_mission` (action `vaubaan.mission-edit`, row 2): the Careful template lets a rename
run freely and asks first for an edit, like issuing. Both go through the creator's own
"Edit mission" (`MissionService.edit`): same key, one version in the History authored by the calling
mission, one `mission-changed` entry with `via_mission_id`, bounded by the creator's authority now
and refused whole (`uncovered`) beyond it. `vaubaan__preview_mission` (then `preview_policy`) takes an optional `mission_id`
to preview the edit. The rule of the decision covers both: the calling mission renames and edits
only the missions it prepared, and an edit never adds a Vaubaan account. The host ports gain `editView`,
`previewEdit` and `edit`; `setGate`, `setLimits`, `changePermissions`, `restore`, `duplicate` and
`verifyToken` stay out.

### Consequences

- A mission's labels move only inside a whole edit, judged as at issuance; nothing answers a
  request alone. (Since 2026-12-13 a mission carries no right, limit or ask: those are its labels'.)
- Plugin 0.4.0 added the two actions; a label gains them only when a user of the account edits its
  rights.

## Amendment 2026-12-18: the plugin acts for the person of the Vaubaan account

A mission is reached through its accounts and its creator holds no right
([a-mission-is-reached-through-its-accounts-and-a-token-is-a-name](a-mission-is-reached-through-its-accounts-and-a-token-is-a-name.md)),
so "the creator" above becomes **the person of the Vaubaan account** the call goes through: its one
active user, read at each call (`VaubaanCaller.userId`). Every act, an edit's authority bound and
the `administrator-only` check are theirs; the missions it lists are the ones that person reaches.
With no active user on that account (its person deactivated), a call is refused
`account-unavailable` and nothing is touched; reactivated, the same key works again. A key is a
name: every key of the platform mission acts alike. Rejected: the creator of the platform mission
(a person who left would keep acting through it, and one who never used the account could).

## Amendment 2026-12-18: missions without an end, one request tool

A mission has no end: it lasts until revoked, so the bound "a prepared mission never ends after the
one that prepared it" and the refusal `outlives-calling-mission` go. The one host tool an agent
follows a request with is `vaubaan__request`
([a-refused-call-raises-one-request-of-five-sorts](a-refused-call-raises-one-request-of-five-sorts.md)).
