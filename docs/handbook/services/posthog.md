---
title: PostHog plugin
tracks:
  - plugins/posthog/src/
  - plugins/posthog/README.md
last_reviewed: 2026-12-16
---

# PostHog plugin — handbook

`@vaubaan/plugin-posthog`: reads, SQL over events, saved analyses and feature flags, over PostHog's
REST API. The model and its reasons are product rules: spec [`posthog.md`](../../spec/posthog.md);
why not PostHog's MCP server: ADR
[posthog-tools-from-the-rest-api](../../decisions/posthog-tools-from-the-rest-api.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  (no action: nothing reaches the account)
└─ project  · sorted by rules on name (`*-staging`) or by hand
   │  ▸ Read dashboards, insights, flags, experiments and errors
   │  ▸ Query the project's events in SQL
   │  ▸ Save an insight, a dashboard or an annotation
   │  ▸ Create, change, enable or disable a feature flag
   │  ▸ Delete a feature flag
   │  ▸ Uncategorized write
   └─ dashboard
      └─ feature flag
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/posthog/src/call.ts) — `readCall`, the one reader: tool, declared
  arguments, project, grammars, then the slices **and** the request. `classify` keeps the first,
  `execute` the second.
- [`src/execute.ts`](../../../plugins/posthog/src/execute.ts) — the region host, `request`,
  discovery.
- [`src/credential.ts`](../../../plugins/posthog/src/credential.ts) — the key, the region field, the
  scopes and `verify`.

## Invariants

- **The project is in the path, from the mission's resource**: `/api/projects/<ref>/…`. No tool
  declares PostHog's `project_id`, so an agent naming one is refused as an undeclared argument;
  `switch-project`, `switch-organization` and PostHog's tool that runs any tool on another account
  are not tools here.
- **Nothing reaches the root** (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):
  the root word is "account" (the personal API key, which may span several organizations), and
  every group and the fallback sit at the project. The root card shows only "nothing reaches the
  account".
- **Requests are built field by field** in `readCall`; undeclared arguments are refused in
  `classify` and again in `execute` (the same reader). `query` (an insight's) and `filters` (a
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
