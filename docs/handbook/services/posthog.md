---
title: PostHog plugin
tracks:
  - plugins/posthog/src/
  - plugins/posthog/README.md
last_reviewed: 2026-12-18
---

# PostHog plugin — handbook

`@vaubaan/plugin-posthog`: reads, SQL over events, saved analyses and feature flags, over PostHog's
REST API. The model and its reasons are product rules: spec [`posthog.md`](../../spec/posthog.md);
why not PostHog's MCP server: ADR
[posthog-tools-from-the-rest-api](../../decisions/posthog-tools-from-the-rest-api.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/resource-types.ts` and `src/actions.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  (no action: nothing reaches the account)
└─ project  · sorted by rules on name (`*-staging`) or by hand
      ▸ Read dashboards, insights, flags, experiments and errors
      ▸ Query the project's events in SQL
      ▸ Save an insight, a dashboard or an annotation
      ▸ Create, change, enable or disable a feature flag
      ▸ Delete a feature flag
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/posthog/src/call.ts) — `readCall`, the one reader: declared
  arguments, project, then the tool (an unknown one refused by `readTool`'s default) and
  grammars, then the slices **and** the request. `parts` turns the first into actions, `execute`
  sends the second.
- [`src/execute.ts`](../../../plugins/posthog/src/execute.ts) — the region host, `request`,
  discovery. A discovery cut by a cap while PostHog holds more (over `MAX_ORGANIZATIONS`
  organizations, a project page with a `next` link, a key limited to more than
  `MAX_PROJECTS_PER_ORGANIZATION` projects) returns `truncated: true`: the host marks no unseen
  project as gone.
- [`src/parts.ts`](../../../plugins/posthog/src/parts.ts) — SDK 6: the parts of a call, read off
  the same `readCall`; [`src/actions.yaml`](../../../plugins/posthog/src/actions.yaml) and
  [`src/resource-types.ts`](../../../plugins/posthog/src/resource-types.ts) declare what they name.
- [`src/credential.ts`](../../../plugins/posthog/src/credential.ts) — the key, the region field, the
  scopes and `verify`.

## Invariants

- **The project is in the path, from the mission's resource**: `/api/projects/<ref>/…`. No tool
  declares PostHog's `project_id`, so an agent naming one is refused as an undeclared argument;
  `switch-project`, `switch-organization` and PostHog's tool that runs any tool on another account
  are not tools here.
- **Nothing reaches the root** (SDK 6): the root is the account, the personal API key, which may
  span several organizations, so PostHog gives it no id and its ref is the conventional
  `account`. Discovery lists it first, then each project with `parent: account`; `resolveProject`
  never takes it for a project. Every part is on a project.
- **A flag delete carries the flag write** (`flag-write` with `flag-delete`), as the 5.x slices
  did: a label allowing only the delete gains nothing from the port.
- **A call names its project** (SDK 6): `project` is required and never deduced, even when the
  mission holds one. A refusal names and counts no project; PostHog has no tool listing them, so it
  sends to the mission's catalog (`GET /mcp/catalog`).
- **Porting table** (frozen in [migration 0083's inputs](../../../apps/gateway/migrations/inputs/0083/inputs.json)):
  every id is kept but the fallback `posthog.uncategorized-write`, which drops (`tombe`). The 5.x
  classifier, catalog, paths and data model are gone (lot 7).
- **Requests are built field by field** in `readCall`; undeclared arguments are refused in
  `parts` and again in `execute` (the same reader). `query` (an insight's) and `filters` (a
  flag's) are forwarded as the objects given: they are the content of the write, not an
  identifier.
- **Identifiers are checked, never escaped**: numeric ids `^[1-9][0-9]{0,17}$`, an error issue a
  UUID, a flag key `[A-Za-z0-9_-]`. A number or a string of digits is accepted and sent as digits.
- **An annotation is the project's or one insight's**: `scope` is set by the plugin (`project`, or
  `dashboard_item` with `dashboard_item`), never an argument, so no annotation lands on the whole
  organization.
- **A flag deletion is PostHog's soft delete** (`PATCH … {deleted: true}`), as PostHog's own MCP
  tool does; it touches `flag-write` and `flag-delete`.
- **The region is the account's, never guessed**: `regionOf` reads the `region` field (`us`/`eu`,
  any case); `verify` asks that region only.
- `insights-list` asks `saved=true`: unsaved insights are PostHog's scratch work.

## Use cases and default limits

The test kit replays the use cases of [`src/demo.ts`](../../../plugins/posthog/src/demo.ts) on an invented account with a production and a staging project
and counts the calls of a busy working day per action (`tests/unit/sdk6.test.ts`): a heavy day,
not an average one, and every action reached by at least one use case. Each default limit is that
day times the headroom of the action's row (risk model §4.6: about twice the day for a harmless
read, tight for an act that cannot be repaired), rounded up to the next number of 1, 2, 3, 4, 5, 6,
8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100…: ×2 in row 1 (harmless), ×1.5 in row 2 (worth a
look), ×1.25 in row 3 (repairable at a price), ×1 in row 4 (cannot be repaired). The templates then
multiply it by 1, 3 or 10 (Careful, Trusting, Autonomous), so a low default stays workable. The
rate ceilings are the 5.x rate limits, unchanged: they protect the service's API, never a user's
right.

Use cases (runs per busy day): open the growth dashboard and refresh its key insights (6), answer a product question no saved insight answers, in SQL (8), save a finding as an insight on a new dashboard (2), list the active errors and read the two worst (6), mark a release on the charts (2), read how a running experiment does (3), create a flag on staging, then widen it and switch it on (2), switch off a flag that broke checkout (1), delete a flag no code reads any more (1).

| Action                                                                              | Row | Busy day | Default limit |
| ----------------------------------------------------------------------------------- | --- | -------- | ------------- |
| Read dashboards, insights, flags, experiments and errors (`posthog.read-analytics`) | 1   | 70       | 150 per day   |
| Query the project's events in SQL (`posthog.read-events`)                           | 2   | 16       | 25 per day    |
| Save an insight, a dashboard or an annotation (`posthog.analysis-write`)            | 1   | 6        | 12 per day    |
| Create, change, enable or disable a feature flag (`posthog.flag-write`)             | 3   | 8        | 10 per day    |
| Delete a feature flag (`posthog.flag-delete`)                                       | 3   | 1        | 2 per day     |

## Traps

- **A key works in its region only**: on the other host it answers 401, which `verify` turns into
  "check the key, or choose the region".
- **Scopes are per family, write includes read**: a missing scope is a 403 naming it, thrown as
  `UpstreamAuthError(403)`; the account is not expired by it.
- **`version` on a flag**: a flag carries a top-level `version` (1 at creation, +1 per change,
  seen live 2026-12-01); PostHog refuses a change without the `version` of the latest read once
  the flag has been edited, so the agent reads the flag, then passes it.
- **A key limited to some projects is refused every organization-level route** (403 "API keys
  with scoped projects are only supported on project-based endpoints", PostHog's
  `APIScopePermission`), the organization's project list included. Discovery therefore reads the
  key first (`/api/personal_api_keys/@current/`, open to any personal key): its `scoped_teams` are
  the projects, named from `@me`'s current organization, else by their id. Any other key: the
  projects of each organization, passing over one answering 403 (a key limited to another
  organization); a key that reaches no project lists none.
- **Identifiers seen live** (2026-12-01): a project's `id` is a JSON number (`377489`), equal to
  its `project_id` and to its environment's id; an organization's id is a UUID-shaped string.
- SQL draws on the key's hourly query budget and is rate-limited (2400/hour, "API overview"); a
  429 is thrown as `UpstreamHttpError`.

## Outside the repo

- A **personal API key** (`phx_…`) made on Settings › Personal API keys, with Dashboard, Insight,
  Feature flag and Annotation at Write, Experiment, Error tracking and Query at Read, plus User and
  Project at Read (the guide lists them). Keys do not expire; deleting it at PostHog ends the
  account.
- The owner may label each project in the gateway (`prod`, `staging`…); nothing in PostHog holds it.
- Self-hosted PostHog is not served (spec §9).

## Debug

- `project 'N' is not a PostHog project of this mission` → select the project on the account; a
  refresh of resources lists projects created since.
- `… lacks the User: Read scope` at paste → edit the key's scopes at PostHog, paste again.
- 403 on a tool → the key lacks that tool's scope (the connect page lists which scope serves which
  tool).
- `nothing to change` on `update-feature-flag` → pass `name`, `filters` or `active`.
