---
title: Give my agent my product's services
status: proposed
actors: [developer, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-01
---

# Give my agent my product's services

As a developer, I want my agent to reach the services my product runs on (its analytics, its
video, its email) through a mission, so that it can read and change them under the limits I set
instead of holding my keys.

## Let my agent work on my PostHog analytics

Spec: [posthog](../spec/posthog.md).

### Connect a PostHog account with a personal API key

status: proposed
creates: account, resource
relieves: a-token-that-can-do-anything
spec: ../spec/posthog.md#3-account-and-resources
acceptance:

- Pasting a personal API key and its cloud region (US or EU) connects the account; a key PostHog refuses in that region is refused with a message saying to check the key or the region.
- Each project the key reaches becomes one resource, named after the project.
- The connect page names the scopes to tick and which tools each one serves.

### Read dashboards, insights, flags, experiments and errors of a mission's project

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/posthog.md#5-risk-catalog
acceptance:

- Every read tool answers for the project of the mission and refuses a project outside it.
- A read touches only `posthog.read-analytics`.

### Query a project's events in SQL under a permission of its own

status: proposed
requires: mission, resource
creates: event
spec: ../spec/posthog.md#5-risk-catalog
acceptance:

- `posthog__execute-sql` touches `posthog.read-events`, never `posthog.read-analytics`.
- A mission holding only the analytics reads is refused the SQL tool, with the permission named.

### Save insights, dashboards and annotations

status: proposed
requires: mission, resource
creates: event
spec: ../spec/posthog.md#5-risk-catalog
acceptance:

- Creating an insight, a dashboard or an annotation touches `posthog.analysis-write`.
- An annotation is always created on the project, never on the organization.

### Change or delete a feature flag

status: proposed
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
spec: ../spec/posthog.md#5-risk-catalog
acceptance:

- Creating, updating, enabling or disabling a flag touches `posthog.flag-write`.
- Deleting a flag touches `posthog.flag-write` and `posthog.flag-delete`.
- Under the Careful trust level, each of these waits for a yes.
