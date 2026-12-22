---
title: Google Calendar plugin
tracks:
  - plugins/google-calendar/src/
  - plugins/google-calendar/package.json
last_reviewed: 2026-12-18
---

# Google Calendar plugin — handbook

`@vaubaan/plugin-google-calendar`: its own nine tools on Google's Calendar REST API v3
(`https://www.googleapis.com/calendar/v3`), called with an access token from the OAuth broker the
instance is enrolled with
([google-calendar-through-an-oauth-broker](../../decisions/google-calendar-through-an-oauth-broker.md),
[oauth-broker-stateless-in-an-attested-enclave](../../decisions/oauth-broker-stateless-in-an-attested-enclave.md),
[broker contract](../oauth-broker-contract.md)). One resource per calendar; no service label. Rules
common to every plugin: [services README](README.md). 2.0.0 declares SDK 6 ([ADR](../../decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md)):
the Google account is the root, holding the calendar list and free/busy; each calendar is a
resource of type `calendar` under it. Discovery lists the root first (type `account`, ref the
address of the primary calendar, `me` when there is none); `calendarsOf` never counts it as a
calendar. `parts` declines every call with `ROOT_UNKNOWN` when the root is missing (reconnect the account). SDK 6 files: `src/resource-types.ts`, `src/actions.yaml` (the same ids),
`src/parts.ts`, `src/demo.ts`, and migration 0083's frozen inputs (only the fallback
`google-calendar.uncategorized-write` falls). Each person or meeting room an event invites is an
attendee under the calendar, named by the call, sorted by the user's rules on the address and
its `domain` (decision A): `google-calendar.invite` on each, the account itself left out. A
calendar is not the root, so the type is `underParent`: an attendee's ref is
`<calendar ref>:<address>`. The
two zone invitations drop in the porting table; migration 0083's frozen inputs turn each calendar's
`internal_domains` into the attendee label `internal`. On the attendee, a default rule `name is <account_email>` (the value read from the calendar's metadata when the rule is written: when the account is added, and by the migration) sends the account's own address to the label `self`, which starts with no rights; without that value the rule is not written and the address stays Unsorted (P783: no built-in correspondent) (an invitation leaves the account out, so it catches nothing today). A meeting room, internal in 5.x by its
Google domain, is Unsorted until the user sorts it.

The resource tree below is the 5.x one, regenerated when 5.x is removed; the SDK 6 tree is in the introduction above.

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
- **Two barriers, two roles**: the grammar (`eventId`, `calendarRefFromArgument`) checks the id's
  shape and refuses `a b`, `*`; `pathSegment` checks only the URL path structure (one segment: not
  empty, no dot segment, no `/ ? # % \` nor control character, then percent-encoded). It lets a
  well-formed-but-wrong value through encoded (`a b` → `a%20b`), so the grammar is the shape
  barrier; each is proved alone in `tests/unit/identifiers.test.ts`.

## What a refusal of parts() says

`parts` receives every resource of the account, the mission's and the others, so a refusal repeats only what the agent gave and points to where it finds what it may name: it names no resource and counts none (porting guide, "What a refusal of parts() says"; `assertDeclinesTellNothing` in `tests/unit/sdk6.test.ts`). `calendarId` is **required** on every tool that acts on a calendar, with no implicit default: a call without it is declined (`CALENDAR_MISSING`), never sent to the primary calendar. The agent may give Google's alias `primary`: it names the calendar whose id is the address of the account's root (the root's ref), resolved from the root alone, never by looking for `metadata.primary` among the other calendars. When that calendar is not among the resources given, the refusal says `'primary' is not a known calendar` and never which calendar it is. Every refusal points to `google_calendar__list_calendars`. `list_calendars` acts on the root: an account holding no calendar lists none, and no refusal says so.

**The root reaches `execute` read-only** (Refacto, 2026-12-21): `execute` reads the call again against `resourcesWithRoot(ctx)`, what the mission reaches (`ctx.resources`, `held.reached`) plus the account's root in `ctx.root`, which the host passes whether or not the mission picks the root label. So a mission that holds the calendar without the root gets `primary` resolved from the root, as `parts()` did. The root carries no right there and is never a target of the call: `ctx.resources` stays what the mission reaches (`tests/unit/execute*.test.ts`, "a mission that holds the calendar… without the root").

## Demo data, use cases and default limits

`src/demo.ts` is the demo data (Nora, who leads sales at an invented furniture maker, her primary
calendar and the sales team's) and the use cases; `tests/unit/sdk6.test.ts` replays them and fails
when a call does not split or a busy day passes a default limit. A busy day is a heavy day of one
assistant agent on her account: the agenda looked at five times, rooms booked for the team,
clients invited, meetings moved and cancelled with their guests told, invitations answered, focus
time blocked. Every room or person invited is an attendee part; the calendars carry what discovery
writes on them (her address, her company's domain).

The rule of the margin (lot 8, from risk model §4.6): default limit = the busy day × 2 for row 1
(harmless), × 1.5 for row 2, × 1.25 for row 3, × 1 for row 4 (cannot be repaired), rounded up to
the next of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250,
300, … The templates then multiply by 1, 3 and 10 (Careful, Trusting, Autonomous). Rate ceilings
are the service's speed and did not change.

| Action                                                                                         | Row | Busy day | Default limit |
| ---------------------------------------------------------------------------------------------- | --- | -------- | ------------- |
| List the calendars of the mission (`google-calendar.calendar-list`)                            | 1   | 5        | 10 per day    |
| Read events (titles, times, places, guests, descriptions) (`google-calendar.event-read`)       | 2   | 22       | 40 per day    |
| Read when people are free or busy (`google-calendar.free-busy-read`)                           | 1   | 7        | 15 per day    |
| Create events (`google-calendar.event-create`)                                                 | 1   | 9        | 20 per day    |
| Change events (time, title, description, place, guests) (`google-calendar.event-change`)       | 3   | 5        | 8 per day     |
| Delete events (`google-calendar.event-delete`)                                                 | 3   | 1        | 2 per day     |
| Answer invitations (accept, maybe, decline) (`google-calendar.event-respond`)                  | 1   | 6        | 12 per day    |
| Invite an attendee (`google-calendar.invite`)                                                  | 4   | 8        | 8 per day     |
| Let Google email the guests about a change or a cancellation (`google-calendar.notify-guests`) | 4   | 6        | 6 per day     |

The use cases, calls per run, and runs in a busy day:

- `look-at-the-agenda` — 1 list_calendars, 2 list_events; 5 runs.
- `book-a-room-for-the-team` — 1 suggest_time, 1 create_event; 4 runs.
- `meet-a-client` — 1 suggest_time, 1 create_event; 3 runs.
- `move-a-meeting` — 1 get_event, 1 update_event; 4 runs.
- `add-a-guest` — 1 get_event, 1 update_event; 1 run.
- `answer-invitations` — 1 search_events, 1 respond_to_event; 6 runs.
- `block-focus-time` — 1 create_event; 2 runs.
- `cancel-a-meeting` — 1 get_event, 1 delete_event; 1 run.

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
