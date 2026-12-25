---
title: Audit — Overview, Record, mission log view, retention, administrative entries
tracks:
  - apps/gateway/src/server/audit/
  - apps/gateway/src/server/execution/call-path.ts
  - apps/gateway/src/server/budget/retention.ts
  - apps/gateway/src/server/store/repositories/audit.ts
  - apps/gateway/src/server/store/repositories/audit-json.ts
  - apps/gateway/src/server/store/repositories/mission-logs.ts
  - apps/gateway/src/app/(app)/activity/
  - apps/gateway/src/app/(app)/missions/[id]/activity/
  - apps/gateway/tests/integration/audit/admin-mutations.test.ts
  - packages/gateway-core/src/audit.ts
last_reviewed: 2026-12-21
---

# Audit — handbook

How the record is read (Activity's Overview and Record, the activity of one mission), purged, and kept complete for administrative acts. Spec: [vaubaan-gateway](../spec/vaubaan-gateway.md) §4.2 "Activity", §6, §8; entry shapes and the writer: [gateway-core](gateway-core.md); tables and append-only triggers: [store](store.md). This module only reads, and purges.

## Start here

- [`query-service.ts`](../../apps/gateway/src/server/audit/query-service.ts) — `search`, `scopeOf`, `standingOn`, the views: the Record (`/activity/record`), the one log of calls, changes and mission events; its filters are `filters.ts`.
- [`store/repositories/audit.ts`](../../apps/gateway/src/server/store/repositories/audit.ts) — `scopePredicate`, the one visibility predicate.
- [`overview.ts`](../../apps/gateway/src/server/audit/overview.ts) — the Overview (`/activity`): per mission the reader created or is a current member of (every mission for an operator; `eventScopeOf`), calls, waiting requests, bytes, accounts, key holders, use of the period, what expires soon; the page's links and use per action are `app/(app)/activity/overview-model.ts`.
- [`paging.ts`](../../apps/gateway/src/server/audit/paging.ts) — the pages of the Record: `?cursor=` (older), `?after=` (newer), `?at=` (first line's number).
- [`mission-log-view.ts`](../../apps/gateway/src/server/audit/mission-log-view.ts) — the activity of one mission, its mission log (`/missions/<id>/activity`): what waits, who called, usage, periods, and its latest events for the mission page.
- [`retention.ts`](../../apps/gateway/src/server/audit/retention.ts) — the sweeper, the audit's only delete path.
- [`admin-mutations.test.ts`](../../apps/gateway/tests/integration/audit/admin-mutations.test.ts) — the guard that every mutation writes an entry.

## Invariants

- **Scope first, in SQL.** `AuditRepo.search` applies the viewer's scope, then the filters, then the keyset, so a filter only narrows. `scopePredicate` is plain `IN` subqueries (portable to Postgres); a dimension the scope lacks is an always-false piece.
- **A filter never widens nor reveals.** An unreadable value is dropped and listed in `problems`; an unknown email matches nothing, like a known user with no entry.
- **Arguments are never readable.** An entry holds only their fingerprint, an unsalted SHA-256 guessable for low-entropy values (threat model, A9), so `standingOn` shows it only to who answers for the call; `withoutArguments` also masks fingerprints and `args`-like keys at any depth of `before`/`after` (defence in depth).
- **A page of Activity is its address.** Pages of 50, keyset `(ts, id)`: `cursor` reads older than a line, `after` reads newer (the store reads ascending, `pageOf` turns it back), so concurrent writes do not shift a page; `at` only numbers the lines ("Lines 51–100") and never decides what is shown. Every page is a server render of one search, authorized like the first. No endpoint or server action returns rows. The filters (`FilterForm`) build the address and follow it; their fields are uncontrolled, so they are re-set from the address when it changes another way (a period, Clear, Back); the box of rows is keyed by its page so a new page starts at its top.
- **A mission's events are administrative entries, once each.** Every event of a mission's life has its entry in the Record (raised limit, reset, approval, edit, key, request refused, permission requested, resources added); a request a call opened is that refused call's line, and a request that expires unanswered is `request-expired`, written by `RequestService` with actor `schedule` (labelled "The gateway’s schedule") whether the sweep or a late answer flips it. Their object is the mission or the request, so a member reads them through `scopePredicate` and an account's owner does not: a mission's life mixes every account of the mission (spec §4.2 "Accounts": only the account's part). Kind `mission` selects those acts plus the calls refused with `approval-required` or `limit-reached` (`store/repositories/audit-sql.ts`); `unlabelled` selects the calls with no agent label.
- **Every public service method is classified.** `admin-mutations.test.ts` parses the classes under `server/{accounts,missions,auth,requests,telemetry,instance,authority,shares,groups,users,vaubaan}`; each method is a read, a mutation (driver + expected entry) or an exemption with a reason. A new method fails until classified.
- **Who answers a "reach this resource" is read from the mission, not the row** (P852): it has
  no `account_id` but the one the agent named, so `mission-log-view.ts` (`answers`) asks
  `answersRequest` (`requests/answerers.ts`: a user of the mission's accounts
  of the tool's service, or its creator). A yes is `reach-request-granted`, its `after` the
  mission and the account, resource and label the yes found and wrote on the user's own
  accounts. Entries written before keep `refusal_code: resource-unsorted`
  (`RecordedRefusalCode`): read and worded, never written again.
- **A new object type does not compile until labelled**: `objectLabel` is a `switch` over `AdminObjectType` with no `default`. A share is labelled through the account its entry names (`account_id` in `before`/`after`): the store reads a share only with its account.
- **"Where" is the path a call's parts named, written when it is decided** (migration 0049, `audit.where_json`): the execution module's writer `withCallPath` (`server/execution/call-path.ts`) walks each part's resource up its parents as the account lists them (`parent_ref`, the type in `level`), from below the root down, and keeps what every part agrees on, each resource with its display name then. A part on the root type takes no side (the account is drawn before the path, and Railway's agent carries its session there beside its environment parts); two parts in two environments stop the path at their project; a resource the account does not list yet ends its chain by its ref, unnamed. A failure to read it is logged (`call path not recorded`) and the entry is written without it. The same writer keeps the name of `resource_ref` as the account lists it then (`audit.resource_name`, migration 0084; null when it is not listed). `On` (`activity/record/cells.tsx`) draws account › each step; an entry without one (before 0049, refused before the split, a call on the root alone, or written between step 17b and this writer) draws account › its `resource_name`, else its `resource_ref` shortened (`shortRef`), whole on hover. Entries written from 5.x slices keep their path as it was (`level` an entity of `paths.levels`, `ref` the segment).
- **A change reads in words from the keys it holds**, not per act (`changeLines`): an unknown key is printed under its own name, never dropped.
- **The server holds no sentence** for a mission's events on its own page: typed `MissionLogEventView` fields only (`parseEventDetails`), worded by `eventWords`; a kind from a later version prints as stored.
- **An act the code no longer knows is history, not corruption.** `audit` refuses UPDATE, so retired acts stay (the `gate-opened` / `gate-changed` of the gates labels replaced, the `account-rule-changed` of the "Never in the same mission" rules migration 0066 dropped, kept by every gateway moved to labels): the reader turns any stored act outside `ADMIN_ACTS` into `unknown-act` with `stored_act` ("made a change this version no longer describes"; the detail shows the stored word), and `append` refuses to write `unknown-act`. An unknown `kind` or `object_type` is still refused as a corrupt row (`audit/history-acts.test.ts`, `store/corrupt-rows.test.ts`).
- **The Overview sums in SQL, once for every mission.** `AuditRepo.callTotals` is one `GROUP BY mission_id, account_id, token_kind, token_holder` over the call entries of the missions in scope since the span's start (`missionScopePiece`: missions created, current memberships, or all), read from the covering partial index `audit_calls_overview` (0038); `totalsByMission` folds it per mission, account and holder. Missions (`listInScope`: running, or called in the span) and waiting requests (`countOpenInScope`) are one statement each. Per mission it reads only what the mission page reads: the record and `MissionService.standing` (derived status and the budget's `stateOf`). Checked with `EXPLAIN` on 100k entries: index-only for a person and for an operator, tens of milliseconds.
- **Bytes are the meter's, on the entry** (`request_bytes`, `response_bytes`, migration 0038, [gateway-core](gateway-core.md)): only forwarded calls carry them; the Overview sums what is known (`COALESCE(SUM(…), 0)`) and older entries add nothing.
- **Usage comes from counters, not the audit.** `consumed` / `remaining` read `mission_log_counters`; a granted claim lowers a counter, so "counted" can go down.
- **The History of a mission is not the audit.** `mission_versions` (spec §4.2 "History") is never swept: it stays as long as the mission ([missions](missions.md), [store](store.md)).
- **The mission log history leaves with the audit.** One `retention_days` for both; per mission log, in one transaction, events of `PERIOD_STATE_EVENT_KINDS` written since the current period started and the current period's counters are kept, whatever their age.

## Traps

- **A lost part is an act, not state.** A revocation writes `mission-account-lost` for each mission that lost the account, through `appendUnlessLatest` (two concurrent acts write one entry). The execution door detects a lost part on its own and writes no administrative entry. `mission-orphaned`, `mission-restored`, `mission-account-restored` and the `mission-member-*` acts are history: read, never written again.
- **Token holders are never crossed.** The `holder` filter takes `member:<id>` / `named:<name>`; an email names a member (token names cannot contain `@`); a token named like a user id is not that member.
- **An Overview figure links with `from` = the span's start** (`recordHref`), so the Record shows the same lines; "today" starts at midnight UTC.
- **"Expires soon" (`EXPIRING_SOON_DAYS` = 7)** reads a mission's `expiresAt` and, for an account, `expired` or a pasted key's `credentialExpiresAt` (`accountCredentialKind` = `api-key`): an OAuth access token's expiry is refreshed by the gateway and never listed. The fix link is the account page for its owner, Edit mission for the creator; anyone else gets the mission.
- **A resource edit and a discovery name the account as object**, so the account filter and owner visibility need no join; a request decision names the request, resolved to its mission at search.
- **Joins and leaves of future resources (before migration 0048, none since: a label is resolved at the call) named the mission as object** (`mission-resource-joined`, `mission-resource-left`, `after.account_id`), so the mission's creator and members still read them; their actor was the human whose act caused them, or `discovery` (`DISCOVERY_ACTOR_ID`, labelled "The gateway’s discovery") for the automatic refresh (hourly or on open; its own `resources-discovered` entries only when it changed something) and the discovery after a creating call — a pseudo-actor like `schedule` and `bootstrap`, never a user row.
- **A migration writes entries too**: actor `migration` (`MIGRATION_ACTOR_ID`, labelled "A gateway upgrade"), a pseudo-actor like `discovery`, written by SQL at boot. Migration 0040 writes one `account-revoked` per duplicate Vaubaan account it revokes (`after.cause` `duplicate-host-account`, `kept_account_id`, `mission_ids`; [services/vaubaan](services/vaubaan.md)). Its id is a UUIDv7 built in SQL.
- **`countersAgreeWithAudit` on a one-off mission older than the retention** reports a mismatch that is the retention, not a fault.
- **The retention timer is single-process**: one sweep awaited at boot before serving, then hourly; a hosted deployment runs `sweep()` from one job. The two purges fail apart and are retried next interval.
- **The audit purge goes by batches** (`AUDIT_PURGE_BATCH`, 5 000 entries per transaction, the event loop let go between two): every allowed call appends its entry under the same write lock, so a first purge of months of entries does not hold the calls back. The unused accepted-risk sets go with the last batch, the one below the size (an empty one after an exact multiple).

## Debug

- **Entry missing** → scope before filters: is the viewer the creator, a current member, an owner (or through a group) of the account, or an operator? For an administrative entry, does its object resolve to the viewer?
- **Old entry still there** → `retention_days` in the boot config, `audit retention:` log lines.
- **A new method breaks `admin-mutations.test.ts`** → classify it in `RULES`; if it changes state for a user, write the entry and add its driver.
- **Call missing from its label's rows on a mission's page** → `SELECT kind, agent_label, details_json FROM events WHERE id = ?`; a `NULL` column with a label in the details was written outside the mission logs repository.
- **Usage disagrees with the record** → `countersAgreeWithAudit` ([budget-and-mission-logs](budget-and-mission-logs.md)).
