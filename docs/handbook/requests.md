---
title: Requests
tracks:
  - apps/gateway/src/server/requests/
  - apps/gateway/src/server/execution/permission-request.ts
  - apps/gateway/src/server/execution/request-wait.ts
  - apps/gateway/src/server/store/repositories/working-hours.ts
  - packages/gateway-core/src/usual-answer.ts
  - apps/gateway/src/server/store/repositories/requests.ts
  - apps/gateway/src/server/store/repositories/request-account.ts
  - apps/gateway/src/server/store/repositories/account-validators.ts
  - apps/gateway/src/server/authority/validators.ts
  - apps/gateway/src/server/store/repositories/approvals.ts
  - apps/gateway/src/server/store/repositories/permission-requests.ts
  - apps/gateway/src/server/budget/consistency.ts
  - apps/gateway/src/server/budget/mission-log-service.ts
  - apps/gateway/src/server/execution/label-ask.ts
  - apps/gateway/src/server/execution/account-request.ts
  - apps/gateway/src/server/notifications/dispatch.ts
  - apps/gateway/src/app/(app)/waiting/
last_reviewed: 2026-12-17
---

# Requests — handbook

Claims, approval requests and permission requests: the `/r/<id>` URL, the
decision of a validator of the account, the expiry. Spec:
[vaubaan-gateway](../spec/vaubaan-gateway.md) §3.4, §3.5, §3.6, §4.2, §7.6, §7.7;
ADR [atomic-budget-accounting](../decisions/atomic-budget-accounting.md).

## Start here

- [`request-service.ts`](../../apps/gateway/src/server/requests/request-service.ts) — the decisions and the sweep; it hands the reads to [`request-reads.ts`](../../apps/gateway/src/server/requests/request-reads.ts) (inbox, waiting list, the view of one request, the summaries).
- [`request-shapes.ts`](../../apps/gateway/src/server/requests/request-shapes.ts) — what the pages receive; [`request-lines.ts`](../../apps/gateway/src/server/requests/request-lines.ts) — a request read against its mission (its lines, the claimed line and its period).
- [`apply-claim.ts`](../../apps/gateway/src/server/requests/apply-claim.ts), [`apply-approval.ts`](../../apps/gateway/src/server/requests/apply-approval.ts) — each answer applied inside the store's transaction.
- [`requests.ts`](../../apps/gateway/src/server/store/repositories/requests.ts) — the decision transactions.
- [`claim.ts`](../../apps/gateway/src/server/requests/claim.ts), [`approval.ts`](../../apps/gateway/src/server/requests/approval.ts) — options and checks of each kind.
- [`permission-request.ts`](../../apps/gateway/src/server/execution/permission-request.ts) — the `vaubaan__request_permission` tool.
- [`validators.ts`](../../apps/gateway/src/server/authority/validators.ts) — who answers an account's requests: every user, or the users they named (`account_validators`).
- [`request-wait.ts`](../../apps/gateway/src/server/execution/request-wait.ts), [`watch.ts`](../../apps/gateway/src/server/requests/watch.ts) — the agent reads or waits for a request's answer (ADR [bounded-wait-for-a-decision](../decisions/bounded-wait-for-a-decision.md)).

## Invariants

- Claims and approval requests are created by the budget's
  `MissionLogService.recordCall` inside the refusal transaction
  ([budget-and-mission-logs](budget-and-mission-logs.md)); permission requests only by
  `vaubaan__request_permission`. This module starts from the row. Both tell the
  devices of every validator of the account after commit, only for a request
  they created, never one found open ([notifications](notifications.md)). Every
  act that moves a request out of `open` (a decision, the expiry, an edit that
  grants or closes it) calls `requestAnswered` after its write: the generic
  addresses of the other validators hear that another validator answered (never
  who: a notification names nobody); the one who did is not told.
- The usual answer time an agent reads (`usual-answer.ts`) is within working
  hours when it is within those of any validator of the account; the sample is
  every validator's answers on the mission.
- A request touches one account, written when it is dropped
  (`requests.account_id`, from the labels of its lines, `request-account.ts`).
  `RequestReads.answerable()` is the only access check, for every read and
  decision: anyone but a validator of that account gets `forbidden`, existing
  or not. The inbox, the badge, "Waiting for you" and "Answered today" list
  by `AccountValidators.accountsAnsweredBy`. A row with no account (the old
  model) is answered by nobody. They also list the resources a rule's "ask a
  validator" held (`accounts/placement-asks.ts`): no `requests` row and no page
  of their own; each links to the account page, where the yes or no is
  given ([accounts](accounts.md)). The hold notifies the account's validators
  like a request (`placement-asked`, [notifications](notifications.md)).
- The `forbidden` view carries `answered_by` for a user of the account only,
  once the request is decided; for anyone else it is `null`, so the page leaks
  nothing to a stranger guessing ids.
- A validator is a user (`authorityOf` basis `user`): an account
  whose plugin is not registered has no authority, so no validator.
- `approvalView()` and the permission branch of `view()` are the only callers of
  `RequestsRepo.getArguments`, after `answerable()`; the arguments are in no summary,
  event, audit entry, log or `decision_json`.
- The approval view shows `shownArguments()` (`masked-arguments.ts`): the plugin's
  `secretArguments` masked first, then every string over `LONG_VALUE_CHARACTERS` (4096), at any
  depth, cut to `[<size>, sha256:<12 hex>] <first 200 characters>…`. Never applied to what is
  sealed, fingerprinted or replayed. The permission view shows them the same way; no other
  view (inbox, home) does.
- `requestUrl()` builds both the URL a refusal carries and the route that
  answers it.
- `effectiveState()` reads an overdue request as `expired`: no reader depends
  on the sweeper's punctuality.
- No resolution changes a mission or a label, a permission request's included: its yes
  writes a one-call approval (`permission-decision.ts`); an edit of the mission never
  answers a request. A claim is answered by a reset of the claimed line's counter for
  the current period, a new end of the mission, or a refusal; nothing gives back a
  chosen number of calls. A reset lowers counters without touching the audit and
  records the credits in its event: `countersAgreeWithAudit` checks
  `counted + credited == audited`. The `budget-extended` entries and `extend-quota`
  decisions written before stay readable as history; no answer writes them any more.
- An approval is keyed on tool **and** fingerprint, and is consumed only when
  the whole replayed call is allowed.
- A request is about `(holding, risk)` lines (`request_lines`, migration 0029): a
  claim, its one line; an approval request, the gated line of each holding
  the call was judged against; a permission request, the missing lines
  (`permission_refusal_lines`). A gate opened or a claim granted acts on those
  lines only. A caller giving only risk ids (`riskId`/`riskIds`) gets each risk
  in every holding accepting it.
- **The lines are what a request asks.** A request's `riskId`/`riskIds` are read off
  its lines (`requestRiskIdsOf`); the stored `risk_id`/`risk_ids_json` only when no
  line is left. A migration that renames a permission rewrites `request_lines` and
  nothing else (0051): the request page, the grant and a closing event then read the
  new id.
- **A stored refusal follows the same rename, or goes.** A `refusal_id` is handed back
  to `request_permission` long after the call; a migration that renames a permission
  rewrites `permission_refusal_lines` and the refusal's `risk_ids_json` from them, and
  deletes a line with no clear new id, then a refusal left with no line (0052; 0053 for
  0048's qualifiers, on the refusals recorded before 0048 ran): an agent
  refused again asks again. Nothing references a refusal. The same migration reads an
  open permission request's `permission_requests.risk_set` again off its lines, or a
  migrated refusal would open a duplicate instead of joining it.

## Permission requests: one call, approved once

Spec §3.3 bis, ADR [permission-request-asked-by-the-agent](../decisions/permission-request-asked-by-the-agent.md).

- **Who answers**: the validators of the account the call touches (`answerable()`), as for
  every request; the mission's creator only when they are one.
- **A lasting answer** is not given here: the page's note says a user of the account edits the label. The
  page has no "Edit mission" link: a validator is not always the mission's creator, and a
  mission picks labels, it never holds a right of its own.
- **How long a yes lasts**: `approvalValiditySeconds`, as any approval; the request itself
  expires on the usual delay.
- **A request asked before 0058** has no arguments: the page says so and can still be
  approved (the fingerprint binds the call).

## Traps

- `own()` runs before the transaction (it derives `orphaned` through async
  repositories); the synchronous `apply` re-reads the mission's stored status
  and expiry inside `BEGIN IMMEDIATE`, so two decisions never move an expiry
  backwards.
- Bearers are refused on `/r/*` and `/api/requests` even with a valid cookie:
  an executor holding its human's cookie cannot answer for itself.
- Only `/r/*` is rate-limited, per address: a flood never blocks a signed-in
  validator. Without `trusted_proxies` every caller shares one key.
- A request of an orphaned mission still expires on the normal delay: sealed
  arguments must not outlive it. Known wart: the expiry event reads "The
  claim expired unanswered" though only a refusal was possible.
- A wait is woken only through `requestAnswered`: the composition root wraps
  `notifications.events` so that event also calls `RequestWatch.answered`, and
  every module gets the wrapped events. A new act that answers a request must
  emit `requestAnswered`, or a waiting agent sees it only at its next 15 s
  read. An expiry nobody announces is seen the same way, or at once when the
  wait's sleep is cut at `expiresAt`.
- The usual answer time (`usual-answer.ts`) is read after the decision
  transaction, for an `approval-required` refusal and for an open request in
  `vaubaan__request_status` / `vaubaan__wait_for_request`; a failure to read it
  drops the hint, never the refusal. `answeredOf` keeps only grants and
  refusals of claims and approval requests: `mission-changed` closures write a
  `refused` row with the editor as `decided_by_user_id`, so they are filtered on
  `decision_json.resolution`, not on the state. No saved working hours: the
  default is read in UTC, never the browser's zone (the Settings form only
  offers it).
- A replay needing more gated risks than the open request lists opens a new
  request; one is never widened beyond what the page showed.
- Removing a permission from a mission closes its open claims and approval
  requests in the edit's transaction (`mission-changed`); permission requests
  stay open.
- **One action for one call** (spec §3.3 bis, migrations 0058 and 0060). A `risk-not-accepted`
  refusal seals the call's arguments on its `permission_refusals` row (associated data
  `permission-refusal:<id>`); `askPermission` opens them, seals them again under the new
  request's id before its transaction, and erases them from the refusal. Both columns are in
  `SEALED_COLUMNS`, so a key rotation re-seals them; `sealed-blobs.test.ts` fails on a
  `*_blob` column of the schema that is not. An unasked
  refusal is deleted at its expiry (15 minutes) by the sweeper. A permission request is
  reused only for the same holder, lines **and call** (tool, fingerprint).
- A yes to a permission request goes through `decideApproval` (`decidePermission` in the
  store): only the mission's state is checked, since its risks are by definition none the
  labels accept. The approval carries `approvals.holder` (`holderKeyOf`: `member:<id>` or
  `named:<name>`); the yes to an approval request leaves it NULL, for any holder.
- The replay: the pipeline asks `oneCallPermission` (`approvals.coversOnce`) only for a
  refusal placed in holdings the mission holds with `missing_risks`; a label or an account
  the mission does not hold, "no label" and the instance's own resources carry none and are
  never covered. The budget then charges the accepted risks only (`covered_once` is never
  charged) and finds the holder's approval **again in its own transaction**: of two
  identical replays one consumes it, the other gets `risk-not-accepted` with nothing
  written (`OnceGone`). The edges are `tests/integration/requests/one-call-permission.test.ts`.
- **One more label** (spec §3.3 bis, migration 0061). `withLabelAsk` (`execution/label-ask.ts`)
  wraps the resource stage: on `resource-not-in-mission` for a mission account it checks the
  instance's own resources **first** (no reference, their own sentence), then reads the label
  the cited resource is in through `resourcesByLabel`, as the engine does; "no label" gets the
  "a user of the account sorts it" hint and no reference; a resource a rule's choice holds in
  no label (`AccountSorting.holds`) gets a sentence naming the rule and whether a
  validator was asked (`heldSentence`), and no reference. A label request is stored as kind `permission`
  with `requests.label_id` set (the kind CHECK is not rebuilt): `toRecord` reads it as kind
  `label`. Never filter on `kind = 'label'` in SQL; filter on `label_id IS NOT NULL`.
- A yes to a label request is never judged here: `decideLabelRequest` asks
  `MissionService.judgeLabelGrant`, which runs the creator's own edit judgement (`judgeEdit`
  under the creator's `issuanceContext`) on the mission plus that label. The store then writes
  it with the edit's own `writeAccounts`, inside the decide transaction, only while the
  mission's revision is the judged one, and stamps the version `permission-request`, authored
  by the validator. Audit act `label-request-granted`. The edges are
  `tests/integration/requests/label-request.test.ts`.
- A request for one more account (`vaubaan__request_account`, a service id and a reason) is
  stored as kind `permission` with `requests.service` set and **no `account_id`** (migration
  0062): `toRecord` reads it as kind `account`. It is written whatever exists, so the agent's
  answer (`ACCOUNT_REQUEST_SENT`, no id) and the daily cap read the same with no account.
  Who it reaches is never stored: `requests/account-asks.ts` reads, at each read, the accounts
  of the service the creator can use (`accountsUsableBy`) that the mission does not hold
  while it is open. The inbox (`listOpenAccountAsks` / `listClosedAccountAsks`, filtered per
  user), `answerable` and the notification dispatch (`accountsAsked`) all go through it: a
  request that reaches no account is read by nobody and told to nobody. A yes names the
  account and its label (`{ resolution: 'grant', account_id, label_id }`); it goes through
  `judgeLabelGrant` like a label request, with no check of its own beyond "an account the
  request reaches that this validator answers for" — root on an account
  of one resource (not offered there) is refused by the creator's edit judgement. A yes on a mission revoked, orphaned or expired since the ask is refused first
  (`checkApprovalDecision`: `mission-closed`, `mission-expired`), as for a label request: the
  creator's edit judgement alone would let an expired mission take one. Audit act
  `account-request-granted`. The reuse is per (mission, holder, service);
  the cap is the shared ten per mission per 24 hours. Edges:
  `tests/integration/requests/account-request.test.ts`.
- An approval request has two answers: approve this call, or refuse. No answer opens a
  gate: the gate is the label's (ADR
  [each-label-carries-its-rights-a-mission-picks-labels](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)),
  set to auto by a user of the account.
- Pages word options from `resolution` and problem codes, never from the
  server's `label` / `consequence` strings.

## Debug

- **403 on `/r/…` for the right person** → not a validator of the request's
  account: the users named others (`account_validators`), they are no longer
  a user of it, or `requests.account_id` is NULL (a request of the old
  model); or a bootstrap session. Creating the mission is not enough.
- **429 on `/r/…` for everybody** → `trusted_proxies` empty.
- **`invalid-expiry` on a later date than shown** → another decision extended
  it meanwhile. **`invalid-amount`** → more than the current period consumed.
- **Replay still `risk-not-accepted` after a permission request was approved** → same
  causes as below: other arguments, approval expired or already used (it runs once).
- **Replay still `approval-required` after a grant** → other arguments or
  tool (refusal `fingerprint` vs `approvals.fingerprint`), approval expired
  (10 min default) or consumed, or a gated risk it does not list.
- **`countersAgreeWithAudit` mismatch** → read the period's `reset` /
  `extension` event and its `details.credits`.
- **A gate reads `approval` but calls pass** → the label's right reads `auto` now: an
  user changed it (the audit holds the change).
