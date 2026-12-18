---
title: Google Calendar plugin
tracks:
  - plugins/google-calendar/src/
  - plugins/google-calendar/package.json
last_reviewed: 2026-12-16
---

# Google Calendar plugin — handbook

`@vaubaan/plugin-google-calendar`: its own nine tools on Google's Calendar REST API v3
(`https://www.googleapis.com/calendar/v3`), called with an access token from the OAuth broker the
instance is enrolled with
([google-calendar-through-an-oauth-broker](../../decisions/google-calendar-through-an-oauth-broker.md),
[oauth-broker-stateless-in-an-attested-enclave](../../decisions/oauth-broker-stateless-in-an-attested-enclave.md),
[broker contract](../oauth-broker-contract.md)). One resource per calendar; no service label. Rules
common to every plugin: [services README](README.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
google account  · root, the account itself
│  ▸ List the calendars of the mission
│  ▸ Read when people are free or busy
└─ calendar  · sorted by rules on name (`team-*`) or by hand
   │  ▸ Read events (titles, times, places, guests, descriptions)
   │  ▸ Create events
   │  ▸ Change events (time, title, description, place, guests)
   │  ▸ Delete events
   │  ▸ Answer invitations (accept, maybe, decline)
   │  ▸ Invite people of the company
   │  ▸ Invite people outside the company
   │  ▸ Let Google email the guests about a change or a cancellation
   │  ▸ Uncategorized Google Calendar write
   └─ event
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/google-calendar/src/call.ts) — `readCalendarCall`, shared by
  classify and execute: calendar, event id, attendee zones, argument rules, `sendUpdates` default.
- [`src/execute.ts`](../../../plugins/google-calendar/src/execute.ts) — one REST request per tool
  (two for `update_event` with guests and `respond_to_event`), discovery.
- [`src/tools.ts`](../../../plugins/google-calendar/src/tools.ts) — the tool schemas, ours.

## Invariants

- **Who is invited decides the risk**: each attendee must parse as exactly one address (Gmail's
  rules); each zone present emits its marker, so a colleague and a customer need both
  `invite-internal` and `invite-external`. Rooms (`…@resource.calendar.google.com`) are internal; a
  calendar without `internal_domains` treats everyone as external.
- **An update or delete emails the current guests** unless `sendUpdates: none`; the gateway
  sends `all` when the agent says nothing (`externalOnly` still emails outsiders). The guests are
  unknown before the call, so without `none` it adds `notify-guests`. A response defaults to `none`.
- One risk per write slice, not layered: deleting does not need `event-change`.
- **Two groups sit at root** (SDK 5.0, root word "google account"): "List calendars"
  (`calendar-list`) and "Find free time" (`free-busy-read`). "Read the agenda" (`event-read` only),
  "Schedule", "Invite" and the fallback sit at `calendar`.
- `list_calendars` is answered by the gateway from the mission's calendars; Google's calendarList
  (every calendar of the account) serves discovery only. Its slice is the root leaf
  `calendars-list.R`, naming no calendar, so it is decided at root and not on each calendar's
  label.
- `suggest_time` (`free-busy.R`, root) reads the busy slots of the primary calendar even when the
  mission does not hold it (P715: accepted, free/busy is not content); its group says so.
- A calendar ref is its id with `@` written `~`; calendars whose id holds a `#` (holidays,
  birthdays, contacts) are not discovered. The path carries the id, percent-encoded, after
  `pathSegment` refused `/ ? # %`.

## Traps

- `respond_to_event` reads the event with `maxAttendees=1` (Google then returns only this
  account's entry), then patches `attendeesOmitted: true` with the `self` entry alone: Google's way
  to change only the participant's answer. Not a guest (an event it organises) → refused.
- `update_event` with `addedAttendees` / `removedAttendeeEmails` reads the event and patches the
  merged list (a patch replaces the whole array); a shortened list (`attendeesOmitted`) is refused.
  A patch of times clears the other form (`date: null` / `dateTime: null`).
- `suggest_time` is computed here ([`free-slots.ts`](../../../plugins/google-calendar/src/free-slots.ts))
  from `POST /freeBusy` for the account (its `account_email`, else `primary`) and up to 49 people
  (`calendarExpansionMax` is 50). A person whose free/busy Google cannot tell (`errors[]`) is
  listed in `availabilityUnknown`, not counted busy. No working-hours preference: narrow the window.
- `search_events` honours `calendarId` (the MCP searched the primary one only); `q` is text match.
- Google's 403 also means a rate limit or `forbiddenForNonOrganizer`: discovery maps those reasons
  to `UpstreamHttpError`, any other 403 to the refusal below (execute never expires on a 403).

## Outside the repo

- No Google Cloud project per instance: the broker serving `google` ([configuration](../configuration.md))
  holds the client, whose project must have the **Calendar API** enabled.
- **On a local instance there is no broker**: Vaubaan's installed-app Google client (project
  `vaubaan-desktop`, brand vaubaan.com) serves `google` unless a configured broker does
  ([local-instance-carries-installed-oauth-clients](../../decisions/local-instance-carries-installed-oauth-clients.md)).
  Its project must have the Calendar API enabled; the consent asks the plugin's two scopes with
  `include_granted_scopes`, back on `http://127.0.0.1:<port>/oauth/loopback`. The account page says
  "through Vaubaan's client on this computer"; the refresh token is sealed in the instance and
  revoked at Google's revocation endpoint on disconnect. Until Google verifies the project's
  sensitive scopes, the consent warns of an unverified app.
- No Google Workspace Developer Preview membership and no "Use this client for an AI-powered
  agent" flag on the client: both were for the hosted MCP server (0.3.0), no longer prerequisites.
- Two scopes, never the full `calendar` scope: `calendar.calendarlist.readonly` and
  `calendar.events` (which covers events and freeBusy). The broker's allowlist holds these two only
  (broker 0.2.2).
- Discovery seeds `internal_domains` with the account's domain unless it is a consumer one.
- Service facts read through Context7 (`/websites/developers_google_workspace_calendar_api`,
  2026-11-02): reference pages `calendarList/list`, `events/list`, `events/get`, `events/insert`,
  `events/patch`, `events/delete`, `freebusy/query`, the `events` resource (attendees, `self`,
  `responseStatus`, `attendeesOmitted`), guide `errors`.

## Debug

- "Google refused the Calendar API to this account" at discovery → the Calendar API is off in the
  broker's Google Cloud project, or a Workspace admin blocks the app.
- "Google did not grant every access asked for (missing: …)" at discovery → with granular consent
  the person unticked a box; Google still issued the token. Reconnect and tick every box. Checked
  against the scopes the broker reports at redeem; an empty list is "not reported", never refused.
