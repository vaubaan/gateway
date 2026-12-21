---
title: CalDAV Calendar plugin
tracks:
  - plugins/caldav/src/
  - plugins/caldav/porting/
  - plugins/caldav/package.json
last_reviewed: 2026-12-18
---

# CalDAV Calendar plugin — handbook

`@vaubaan/plugin-caldav`: any CalDAV server (iCloud, Fastmail, Nextcloud…) with a username and an
app password over Basic auth. Not Google: its CalDAV refuses Basic auth, so a Google URL is refused
before anything is sent (that is `google-calendar`). Rules common to every plugin:
[services README](README.md). 2.0.0 declares SDK 6 beside it ([plugin-sdk-6-porting](../plugin-sdk-6-porting.md)): the calendar
home is the root, the account itself (ref the home URL discovery found, named `<user> (<host>)`),
which no call acts on, and without which `parts` declines every call with `ROOT_UNKNOWN` (reconnect the account); each calendar is a resource of type `calendar` under it (`src/resource-types.ts`,
`src/parts.ts`, `src/actions.yaml`, `src/demo.ts`). Each person a write concerns is an attendee
under the calendar, named by the call, sorted by the user's rules on the address and its
`domain` (decision A): `caldav.notify-attendee` on each, the account itself left out. A calendar
is not the root, so the type is `underParent`: an attendee's ref is `<calendar ref>:<address>`.
`porting/action-ids.yaml` drops the three zone rights held on a calendar;
`porting/zone-labels.yaml` turns its company domains and approved contacts into the attendee
labels `internal` and `allowlist`. On the attendee, a default rule `name is one of <account_addresses>`
sends the account's own addresses to the label `self`, which starts with no rights: discovery
puts in each calendar's metadata `account_addresses`, every address the server announced,
lowercased, as a list; without one the rule is not written (P783: no built-in correspondent). A change leaves the
account out, so the rule catches nothing today. `execute` holds a change or a deletion to the people the call
names: anybody else the event concerns refuses it, whatever their zone.

The resource tree below is the 5.x one, regenerated when 5.x is removed; the SDK 6 tree is in the introduction above.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  (no action: nothing reaches the account)
└─ calendar  · sorted by rules on name (`work-*`) or by hand
   │  ▸ List the calendars (names, descriptions)
   │  ▸ Read events (times, titles, places, descriptions, attendees)
   │  ▸ Read events over a wide time range (more than 31 days)
   │  ▸ Create events
   │  ▸ Change events (time, title, place, description, attendees)
   │  ▸ Delete events
   │  ▸ Invite, update or cancel attendees inside the company domains
   │  ▸ Invite, update or cancel attendees on the allowlist
   │  ▸ Invite, update or cancel attendees outside the company and the allowlist
   │  ▸ Uncategorized CalDAV write
   └─ event
```

<!-- resource-tree:end -->

## Start here

- [`src/classify.ts`](../../../plugins/caldav/src/classify.ts) — grammars, attendee zoning, shared
  with execute.
- [`src/dav.ts`](../../../plugins/caldav/src/dav.ts) — every request over `ctx.fetch`, the host
  check (`isAllowedTarget`, `isHomeHost`, `pinnedTo`), multistatus.
- [`src/event.ts`](../../../plugins/caldav/src/event.ts) — event views and writes, the checks
  before a write.
- [`src/ical.ts`](../../../plugins/caldav/src/ical.ts) — the iCalendar codec, syntax only.

## Invariants

- **Nothing reaches the root** (SDK 5.0, root word "account"): the three macro-actions and the
  fallback sit at `calendar`; every slice is rooted at `calendar[<ref>]`, `list_calendars`
  included (one slice per mission calendar, never the calendar home). The data model keeps its
  `account` entity (the principal), but it is no level of `paths`.
- **The credential goes only to the host the person typed, and to one pinned home host.** The
  principal and its redirects stay on the typed host; the calendar home the principal announces may
  be a sibling under the same parent domain (`isHomeHost`; iCloud homes live on
  `p<nn>-caldav.icloud.com`), and from then on the discovery is pinned to that host
  (`pinnedTo`): a calendar listed on any other host is skipped. A call is pinned to the host of its
  stored calendar, checked by the same rule. A parent of two labels or fewer, an IP literal or a
  loopback admits the host alone. Checked before every request, redirects included (manual, at
  most five); `https` → `http` is refused. The residue: on a multi-tenant suffix
  (`*.duckdns.org`), the typed server's own principal can still name a stranger's host as its home,
  once, at discovery.
- **An internal server must be listed by the operator.** Like every plugin, CalDAV reaches the
  public internet only; a server on a private address (or `localhost`) is refused at connect
  unless `plugins.private_hosts` lists it (ADR
  [plugins-reach-the-public-internet-only](../../decisions/plugins-reach-the-public-internet-only.md)).
- **Who a write notifies is what is priced**: a server with scheduling mails the attendees. Zones as
  Gmail's (account `none`, `internal`, `allowlist`, anybody else or a non-`mailto:` address
  `external`); the call's zone is the worst of its people. Zone lists are discovered empty: until
  the owner fills them, everyone else is `external`.
- **A change or deletion states the people it concerns** (`attendees`, `removed_attendees`), since
  the pure classifier cannot read the event. The executor reads it first and declines when one of
  its current people (every `ORGANIZER` and `ATTENDEE` of every `VEVENT`, the account aside) is not
  stated, or is no `mailto:` address, when the etag differs from the agent's, or when someone else
  organizes it (`update_event` only; deleting an invitation declines it and names the organizer).
  Per person, not per zone: SDK 6 prices each attendee on its own.
- Every write is conditional: create `If-None-Match: *`, update and delete `If-Match`; a race is the
  server's `412`, thrown.
- Reads return JSON fields, never raw iCalendar; the executor never writes a control character, so a
  field cannot open a new property. Descriptions are untrusted (invitations arrive unasked).

## What a refusal of parts() says

`parts` receives every resource of the account, the mission's and the others, so a refusal repeats only what the agent gave and points to where it finds what it may name: it names no resource and counts none (porting guide, "What a refusal of parts() says"; `assertDeclinesTellNothing` in `tests/unit/sdk6.test.ts`). A calendar is a type below the root, so `calendar` is **required** on every event tool, even on an account holding one (`CALENDAR_MISSING`), and an id that is not one of the resources given is declined as not known, repeating the id; both point to `caldav__list_calendars`, which answers within the mission. `list_calendars` acts on the root: an account holding no calendar lists none, and no refusal says so.

## Demo data, use cases and default limits

`src/demo.ts` is invented: Ada, who runs a small architecture studio on a Fastmail-like server,
her work and home calendars. Her busy day: the week looked at six times, a quarter's site visits
reviewed, time blocked alone twice, meetings set with the studio (three), a partner firm (two)
and clients (two), three meetings moved, one cancelled meeting removed; every person concerned is
an attendee part.

The rule of the margin (lot 8, from risk model §4.6): default limit = the busy day × 2 for row 1
(harmless), × 1.5 for row 2, × 1.25 for row 3, × 1 for row 4 (cannot be repaired), rounded up to
the next of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250,
300, … The templates then multiply by 1, 3 and 10 (Careful, Trusting, Autonomous). Rate ceilings
are the service's speed and did not change.

| Action                                                                              | Row | Busy day | Default limit |
| ----------------------------------------------------------------------------------- | --- | -------- | ------------- |
| List the calendars (names, descriptions) (`caldav.read-calendars`)                  | 1   | 6        | 12 per day    |
| Read events (times, titles, places, descriptions, attendees) (`caldav.read-events`) | 1   | 22       | 50 per day    |
| Read events over a wide time range (more than 31 days) (`caldav.read-wide-range`)   | 2   | 1        | 2 per day     |
| Create events (`caldav.event-create`)                                               | 1   | 9        | 20 per day    |
| Change events (time, title, place, description, attendees) (`caldav.event-change`)  | 3   | 3        | 4 per day     |
| Delete events (`caldav.event-delete`)                                               | 4   | 1        | 1 per day     |
| Invite, update or cancel an attendee (`caldav.notify-attendee`)                     | 4   | 10       | 10 per day    |

The use cases, calls per run, and runs in a busy day:

- `look-at-the-week` — 1 list_calendars, 2 list_events, 1 get_event; 6 runs.
- `review-the-quarter` — 1 list_events; 1 run.
- `block-time-alone` — 1 create_event; 2 runs.
- `meet-the-studio` — 1 create_event; 3 runs.
- `meet-a-partner` — 1 create_event; 2 runs.
- `meet-a-client` — 1 create_event; 2 runs.
- `move-a-meeting` — 1 get_event, 1 update_event; 3 runs.
- `remove-a-cancelled-meeting` — 1 delete_event; 1 run.

## Traps

- No `tsdav`: it calls the global `fetch` (outside `ctx.fetch`, the test mocks and the identifier
  proof), follows redirects itself (no host check). No `ical.js` (MPL-2.0); `ts-ics` drops
  unmodelled properties on write-back. The one extra dependency is `@xmldom/xmldom`: multistatus
  needs real namespace resolution (any prefix is legal), never a text match.
- The codec never expands a recurrence or converts a time zone: the server filters the range.
- A series with per-occurrence changes (`RECURRENCE-ID`) cannot be retimed or have its attendees
  changed; `delete_event` deletes the whole series.
- Times are written `TZID=<IANA name>` with no `VTIMEZONE` (RFC 7809): iCloud, Fastmail and
  Nextcloud resolve it; another server may show floating times.
- An event with attendees needs an organizer (first `calendar-user-address-set`, else the username
  if it is an e-mail); neither → declined.

## Outside the repo

- App password: iCloud (account.apple.com, Sign-In and Security, App-Specific Passwords; 2FA on;
  `https://caldav.icloud.com`); Fastmail (Privacy & Security, app passwords, "Calendars (CalDAV)";
  `https://caldav.fastmail.com`); Nextcloud (Security, Devices & sessions;
  `https://<cloud>/remote.php/dav`). Menu paths to recheck at the first real account.
- No CalDAV endpoint deletes an app password: revocation is by hand only.

## Debug

- "no CalDAV account answers at …" → no `/.well-known/caldav`: type the documented URL.
- "the server sends the account to a host outside …" → redirect, principal or home on another site,
  or a drop to `http`: type the final URL.
- A calendar is missing → a task list, or shared read-only outside the home; "Refresh" reruns
  discovery.
- `HTTP 403` on a write → read-only or subscribed calendar.
- "the event concerns people the call does not name" → repeat the attendees (and, for a delete, the
  organizer) `get_event` returned.
