---
title: PostHog service — spec
status: draft
---

# PostHog service — spec

> **Status:** draft, 2026-12-01. _What_ the PostHog service exposes and _why_; _how_: the
> [PostHog handbook](../handbook/services/posthog.md). Vocabulary:
> [vaubaan-gateway](./vaubaan-gateway.md) §0; risk model:
> [gateway-risk-model](./gateway-risk-model.md). Why the tools call PostHog's REST API rather than
> its MCP server: ADR [posthog-tools-from-the-rest-api](../decisions/posthog-tools-from-the-rest-api.md).

## 0. Vision

The gateway's **product analytics** service: an agent reads what a product's users do (dashboards,
insights, experiments, errors), saves the analyses it builds, and changes feature flags. The model
is organised around **what a call changes for the product's users**: a read or a saved chart
changes nothing they see, a feature flag changes what they get. Reading raw events is apart from
reading analyses, because events carry the users' personal data.

## 1. Vocabulary

An account ([vaubaan-gateway](./vaubaan-gateway.md) §0) is here what one personal API key
authenticates, in one cloud region.

- **Region** — the PostHog Cloud a key belongs to, `us` or `eu`; a key works in its region only.
- **Project** — a PostHog project: its events, persons and everything below; a resource.
- **Dashboard** — a named set of insights of a project.
- **Insight** — a saved analysis of a project's events (a trend, a funnel, a SQL query) and its
  result.
- **Feature flag** — a switch, with its release conditions, that decides what the product's users
  get.
- **Experiment** — an A/B test running on a feature flag, with its results.
- **Annotation** — a dated note shown on a project's charts.
- **Error issue** — a group of exceptions the product reported, with its occurrences.
- **Events query** — a SQL (HogQL) query over a project's raw tables: events, persons, sessions.

## 2. Data model

One plane, `analytics`, rooted at `project`: `dashboard`, `insight`, `annotation`, `experiment`,
`error-issue`, `flag` (with the verb leaf `delete`), and the synthetic `events`, the raw tables an
events query reads, so a risk can be named for it.

## 3. Account and resources

### 3.1 Credential

A **personal API key** (`phx_…`), pasted with its region. The guide names one scope per family of
tools; a key may be limited to some projects of its organization. A key the chosen region refuses
is refused at paste, saying to check the key or the region; the other region is never tried.

### 3.2 Resources

One resource per project the key reaches (ref: the project's numeric id), with its name; the owner
may label it. Discovery reads a bounded number of projects.

### 3.3 Mission scope

- Every tool names a project of the mission, even when the mission holds one: a project is
  never deduced. A project outside the mission is refused, and a refusal names and counts no
  project.
- The project is in the request path, taken from the mission's resource, never from an argument
  of PostHog's: no tool can reach another project, another organization or another region.

## 4. Tools

The tools take the names of PostHog's own MCP server, prefixed `posthog__`, so an agent that knows
PostHog finds them. First batch:

- reads: `dashboards-get-all`, `dashboard-get`, `insights-list`, `insight-get`, `insight-query`,
  `feature-flag-get-all`, `feature-flag-get-definition`, `experiment-list`, `experiment-get`,
  `annotations-list`, `query-error-tracking-issues-list`, `query-error-tracking-issue`;
- events: `execute-sql`;
- analyses: `insight-create`, `dashboard-create`, `annotation-create`;
- flags: `create-feature-flag`, `update-feature-flag`, `feature-flag-enable`,
  `feature-flag-disable`, `delete-feature-flag`.

## 5. Risk catalog

Ids are `posthog.<name>`; the catalog file holds labels, patterns and vectors.

- `read-analytics` — dashboards, insights and their results, flags, experiments, annotations,
  error issues. Aggregates and definitions; nothing changes.
- `read-events` — an events query: any row of the project's raw tables, **personal data**
  included.
- `analysis-write` — create an insight, a dashboard or a project annotation: seen by the team,
  never by the product's users.
- `flag-write` — create, change, enable or disable a feature flag: **what the product's users get
  changes at once**; turning it back does not undo what they saw.
- `flag-delete` — delete a flag (touched with `flag-write`): code that still reads it gets nothing.
- `uncategorized-write` — the fallback; no tool reaches it.

No risk is qualified by a label: staging versus production is decided by which projects the
mission holds.

## 6. Classification

A pure function of tool, arguments and mission resources.

1. Every slice is rooted at the mission's project the call names.
2. Every slice matches exactly one named entry, never the fallback; a flag deletion ends in a
   `delete` leaf.
3. An identifier (a dashboard, insight, flag, experiment id) is a number, an error issue id a UUID;
   anything else is refused, never escaped.
4. Refused at classification: an unknown tool; an argument the tool does not declare; a project
   outside the mission; an annotation on the organization.

## 7. Guarantees at execution

1. The call is classified again right before execution; a refused call is not sent.
2. Each request is built field by field from the declared arguments; nothing else reaches PostHog.
3. The host is the account's region, the project the mission's resource.

## 8. Out of scope

Persons, cohorts, session replays, surveys, data warehouse, notebooks, organization and project
settings, keys and members, deleting insights or dashboards, launching or ending experiments.
Each can come as a later batch, with its own risk.

## 9. Open points

- **Preset budgets are provisional**, as for every service.
- **Self-hosted PostHog** is not served: the region is US or EU Cloud.
