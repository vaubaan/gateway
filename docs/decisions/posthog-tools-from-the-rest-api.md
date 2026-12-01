---
title: PostHog's tools call its REST API, under the names of its MCP server, in the region of the account
status: accepted
date: 2026-12-01
author: drafted with Claude
---

# PostHog's tools call its REST API, under the names of its MCP server, in the region of the account

## Context

[rewrap-official-mcps](rewrap-official-mcps.md) rewraps a provider's remote MCP server when it
accepts the stored credential, freezing its tool list. PostHog's server (`mcp.posthog.com`) accepts
a personal API key, but:

- its `tools/list` answers only with a key, so the list cannot be frozen from its source;
- it lists 1,355 tools, and a `cli` mode where one `exec` tool runs any of them;
- some tools leave the key's project: `switch-project`, `switch-organization`, and
  `posthog-connection-call`, which runs any tool on another account or region; others take a
  project id as an argument and fall back to the active project only when it is missing;
- each tool wraps one documented REST route (`dashboard-get` is
  `GET /api/projects/{project_id}/dashboards/{id}/`).

PostHog Cloud has two regions, `https://us.posthog.com` and `https://eu.posthog.com`; a key works in
its own only.

## Decision

- The PostHog plugin calls the REST API directly. Its tools take the names of PostHog's MCP tools
  (prefix `posthog__`), declare their arguments themselves, and build each request field by field.
- The project is in the path, from the mission's resource; no argument names one.
- The person picks the region when connecting; it is stored with the key and decides the host of
  every request.

## Consequences

- An exception to the rewrap rule, for a server whose list cannot be frozen and whose tools reach
  outside the mission. A tool PostHog adds reaches no agent until it is written here.
- Field names follow PostHog's OpenAPI schema (`https://us.posthog.com/api/schema/`); a renamed
  field changes the plugin.
- Self-hosted PostHog is not served.

## Rejected alternatives

### Rewrap the MCP server behind an allow-list

`mode=tools`, `tools=<list>` and `x-posthog-project-id` would narrow it, but each forwarded tool's
schema would still be PostHog's, unfrozen, and each project argument would need checking against
the mission.

### Find the region by trying both hosts

One fewer field, but a key would be sent to the region it does not belong to on every connection.
