---
title: SDK 6 — a plugin declares resource types and actions, and splits a call into parts
status: accepted
date: 2026-12-18
author: Renaud Pelissier
---

# SDK 6 — a plugin declares resource types and actions, and splits a call into parts

## Context

SDK 5 describes a service through paths: a data model, levels, a grant, service and qualifying
labels, presets, a risk catalog whose slice patterns turn a classifier's slices into risk ids, and
macro-actions grouping them. The target names none of it
([the-ideal-model-is-the-reference-target](./the-ideal-model-is-the-reference-target.md)): a plugin
declares a tree of resource types, the actions on each, and how a call splits into parts
([gateway-risk-model](../spec/gateway-risk-model.md) §2–§4, §7). 5.1.0 was never published (D8).

## Decision

SDK 6.0.0 states the target's contract and starts a new contract (`SDK_CONTRACT_SINCE` = 6.0.0):

- **`resourceTypes`**: a tree from one root, the account itself. Each type has an id, the
  service's word, one parent (none for the root), its name word, its **rule fields** (typed fields
  read from discovery or the call, and fields of the parent type), whether its resources are
  listed or only named by calls, whether its ref is written under its parent's (`acme/web:main`),
  its **default rules** and an optional narrative.
- **`actions`** (`src/actions.yaml`): `id` `<service>.<name>`, one `type`, label, reason, the five
  facts, a default limit with its period, an optional **rate ceiling**, `deprecated` and
  `replaced_by`. No catch-all, no qualification, no group.
- **`parts(tool, args, resources, account)`** returns `{ parts, creates? }` or `{ declined }`. A
  part is a resource ref, its type, an action of that type and the fields the call gives it.
  `creates` gives the type, parent and name of what a creating call makes, from the same reading.
  No part at all is a gap of the plugin: the host answers `call-declined`.
- **`toolActions`**: the actions each tool's parts may carry. The host leaves out of `tools/list`
  a tool none of whose actions the mission's labels allow, and the test kit checks every part
  against its tool's list.
- **Demo data and use cases** live outside `ServicePlugin`, in `src/demo.ts`
  (`definePluginDemo`): a small invented set of resources and the use cases, each with its calls.
  The test kit replays them and fails without them, the catalog's check reads them, a host never
  loads them (D7).

## Consequences

- Removed from the contract: `paths`, `dataModel`, slices and their grammar, `risk-catalog.yaml`,
  macro-actions, the fallback, `qualified_by`, `acceptable_in_envs`, `caps`, `carries_rights_of`,
  presets, `singleResource` (a root-only tree), `ruleCanName`, the labels handed to `classify` and
  `execute`, and `Resource.env`. Kept: refs written under the parent, the `!` of a rule
  condition, `Resource.type` (ex `level`), `resourceCreatingTools` and `createdResources`.
- A host of SDK 6 loads 6.x builds only, and replaces older ones from the catalog at start.
  No release goes out before every plugin of the repository is ported. Lot 8 ported all of them
  before the switch, so the list of plugins kept out of the build (`PENDING_SDK6`) was never
  written (amendment 2026-12-21).
- The gateway decides on parts: Unsorted, label, right, limit, ask (spec §8). Default rules are
  written at connection. The rate ceiling sits beside the right, never in it (D2, D11).

## Rejected alternatives

### Keep slices inside the host under the name of part

Slices would keep the catalog's patterns as a second reading of every call, and a pattern error
would stay a security hole that no part declaration shows. That is a hidden compatibility layer.

### Demo data inside the plugin object

It loads at every start of a gateway; the requirement belongs to the kit and the catalog (D7).

## Amendment 2026-12-25: SDK 6.1, a split knows which resources the mission reaches

`parts` sees every resource the account lists, so a name looked up among them all told the agent
one bit: another resource of that name exists (threat model A51, P923). SDK 6.1 gives `parts` one
fact of the mission, `PartsAccount.reached`, the refs of the account's resources the mission
reaches, and `resourceByName` resolves a name among those first; a ref still finds any resource
the account lists, so the host can place a part outside the mission and refuse it as before. When
no reached resource bears the name, the one resource outside that does is returned (none or
several: no resource), so the agent's refusal is the same as for a name nowhere and only the
reach request the owner answers names it; `givenName` makes a printable value that is no ref read
as a value no resource bears, so malformed tells nothing either. Rejected too: refusing to resolve
outside the mission at all (the owner, who sees the whole account, would lose the resource the
request is about).
Nothing else of the mission (labels, rights, limits) reaches a split. Rejected: handing `parts`
the mission's resources only (the host needs the account's to place a part, risk model §3.1), and
the host stripping the names of resources outside the mission (it would hold only while every
plugin reads a name where the host strips it, Cloudflare reads `metadata.zone_name`).
