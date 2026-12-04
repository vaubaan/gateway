---
title: Show the maintainer my screens
status: proposed
actors: [team-lead, developer]
spec: ../spec/vaubaan-gateway-09-community-telemetry.md
last_reviewed: 2026-12-04
---

# Show the maintainer my screens

As a person who tries Vaubaan early on my own gateway, I want to let its maintainer see the
screens I see, with my real data, encrypted for the maintainer alone, so that what looks wrong
with real names and real volumes gets fixed without handing anyone my session or my accounts.

Not telemetry: telemetry carries no name, identifier or free text (spec §9), and screens carry all
of them. A separate choice, off by default, for a limited time.

## Allow screen sharing on my instance

status: proposed
requires: instance, administrator
spec: ../spec/vaubaan-gateway-09-community-telemetry.md
acceptance:

- Administration shows "Share screens with the maintainer", off on a new instance and after an update; turned off, the instance sends nothing and makes no request for it
- The setting names who can read what is sent: the fingerprint of the maintainer's public key, which comes with the release, never typed in a form
- A configuration file that sets it to false locks it off, the page saying so

## Share my own screens for an hour

status: proposed
requires: user, instance
spec: ../spec/vaubaan-gateway-09-community-telemetry.md
acceptance:

- Only the person who starts it shares, only their own screens: Settings has "Share my screens for 1 hour", offered when the administrator allowed it; nobody can start it for someone else
- While it runs, a banner on every page says so, with its end time and a "Stop" button; it stops by itself at the end
- Each page and dialog the person opens is sent encrypted to the maintainer's public key; the receiving service and the instance's own store keep no readable copy
- The key shown once at a mission's creation, password and code fields, the second factor's setup and the master key's page are never sent: they appear blanked in what the maintainer reads
- The audit records the start, the end and the number of screens sent, with the person's name

## See what I shared and take it back

status: proposed
requires: user
spec: ../spec/vaubaan-gateway-09-community-telemetry.md
acceptance:

- Settings lists my past sharing sessions: when, for how long, how many screens
- "Ask to delete" on a session sends the maintainer a deletion request naming it; the page shows when it was received
