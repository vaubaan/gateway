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

## Let my agent work on my Mux videos

Spec: [mux](../spec/mux.md).

### Connect a Mux environment with an access token

status: proposed
creates: account, resource
relieves: a-token-that-can-do-anything
spec: ../spec/mux.md#3-account-and-resources
acceptance:

- Pasting an access token's id and secret connects the account, named after its organization and environment.
- The account has one resource, the token's environment.

### Read the videos and live streams of an environment

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/mux.md#4-secrets
acceptance:

- Assets, uploads, live streams and playback metrics read touch `mux.read-video` only.
- No answer carries a stream key: every `stream_key` field is withheld.

### Import, publish or delete a video

status: proposed
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
spec: ../spec/mux.md#5-risk-catalog
acceptance:

- Importing a video from an https URL touches `mux.asset-write`; any other scheme is refused.
- Adding a public playback id touches `mux.playback-write` and `mux.playback-public`; a signed one `mux.playback-write` only.
- Deleting an asset touches `mux.asset-write` and `mux.asset-delete`.

### Run a live stream

status: proposed
requires: mission, resource
creates: event
spec: ../spec/mux.md#5-risk-catalog
acceptance:

- Creating, enabling, disabling a live stream or resetting its key touches `mux.live-write`; deleting it also `mux.live-delete`.
- A reset stream key is not returned to the agent.
