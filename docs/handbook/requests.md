---
title: Requests
tracks:
  - apps/gateway/src/server/requests/
  - apps/gateway/src/server/execution/request-tool.ts
  - apps/gateway/src/server/store/repositories/working-hours.ts
  - packages/gateway-core/src/usual-answer.ts
  - apps/gateway/src/server/store/repositories/requests.ts
  - apps/gateway/src/server/store/repositories/request-raise.ts
  - apps/gateway/src/server/store/repositories/request-rows.ts
  - apps/gateway/src/server/store/repositories/request-account.ts
  - apps/gateway/src/server/authority/bells.ts
  - apps/gateway/src/server/store/repositories/approvals.ts
  - apps/gateway/src/server/store/repositories/label-requests.ts
  - apps/gateway/src/server/budget/consistency.ts
  - apps/gateway/src/server/budget/mission-log-service.ts
  - apps/gateway/src/server/execution/reach-ask.ts
  - apps/gateway/src/server/execution/grant-ask.ts
  - apps/gateway/src/server/accounts/sorting-requests.ts
  - apps/gateway/src/server/notifications/dispatch.ts
  - apps/gateway/src/app/(app)/waiting/
last_reviewed: 2026-12-21
---

# Requests — handbook

A refused call raises at most one request (`requests.sort`): `reset-counter` (a limit
reached), `approve-call` (a gate asks first), `grant-action`, `reach-resource` (the resource
the call names is not one the mission reaches, wherever it is or is not) and `add-label`, now
only for the root of an account on a call naming no resource. `sort-resource` rows are
history, never raised any more. The `/r/<id>` URL, who answers, the expiry.
Spec: [vaubaan-gateway](../spec/vaubaan-gateway.md) §3.4, §3.5, §3.6, §4.2, §7.6, §7.7;
[authority](../spec/vaubaan-gateway-03-authority.md) §3.3 bis–3.6; ADRs
[atomic-budget-accounting](../decisions/atomic-budget-accounting.md),
[a-refused-call-raises-one-request-of-five-sorts](../decisions/a-refused-call-raises-one-request-of-five-sorts.md),
[a-refused-resource-raises-one-reach-request-telling-nothing-of-it](../decisions/a-refused-resource-raises-one-reach-request-telling-nothing-of-it.md).

## Start here

- [`request-service.ts`](../../apps/gateway/src/server/requests/request-service.ts) — the decisions and the sweep; it hands the reads to [`request-reads.ts`](../../apps/gateway/src/server/requests/request-reads.ts) (inbox, waiting list, the view of one request, the summaries).
- [`request-shapes.ts`](../../apps/gateway/src/server/requests/request-shapes.ts) — what the pages receive; [`request-lines.ts`](../../apps/gateway/src/server/requests/request-lines.ts) — a request read against its mission (its lines, the claimed line and its period).
- [`apply-claim.ts`](../../apps/gateway/src/server/requests/apply-claim.ts), [`apply-approval.ts`](../../apps/gateway/src/server/requests/apply-approval.ts) — each answer applied inside the store's transaction.
- [`request-raise.ts`](../../apps/gateway/src/server/store/repositories/request-raise.ts) — `raiseRequestSync`, the one way a refusal opens a request; [`requests.ts`](../../apps/gateway/src/server/store/repositories/requests.ts) — the insert and the decision transactions; [`label-requests.ts`](../../apps/gateway/src/server/store/repositories/label-requests.ts) — the yes to `add-label`.
- [`claim.ts`](../../apps/gateway/src/server/requests/claim.ts), [`approval.ts`](../../apps/gateway/src/server/requests/approval.ts) — options and checks of each sort.
- [`reach-ask.ts`](../../apps/gateway/src/server/execution/reach-ask.ts) — raises `reach-resource` on the resource stage's `label-not-in-mission`, reading nothing of where the resource is; [`grant-ask.ts`](../../apps/gateway/src/server/execution/grant-ask.ts) — raises `grant-action` on `action-not-granted`, and `add-label` for root on a call naming no resource.
- [`reach-decision.ts`](../../apps/gateway/src/server/requests/reach-decision.ts) — the answer to `reach-resource`, on what the answering user finds (`RequestReads.reachFindingOf`); [`answerers.ts`](../../apps/gateway/src/server/requests/answerers.ts) — who answers it.
- [`sorting-decision.ts`](../../apps/gateway/src/server/requests/sorting-decision.ts) — the answer to `grant-action` (and the sorting write a yes to `reach-resource` on Unsorted reuses); the write itself is [`accounts/sorting-requests.ts`](../../apps/gateway/src/server/accounts/sorting-requests.ts) (facts of the page, the draft, through `AccountSortingService.prepare`).
- [`bells.ts`](../../apps/gateway/src/server/authority/bells.ts) — who answers an account's requests (every active user) and whom they ring (`rungOf`: the users whose bell is lit; ADR [a-bell-per-account-and-user-rings-any-user-answers](../decisions/a-bell-per-account-and-user-rings-any-user-answers.md)).
- [`request-tool.ts`](../../apps/gateway/src/server/execution/request-tool.ts), [`watch.ts`](../../apps/gateway/src/server/requests/watch.ts) — `vaubaan__request`, the agent's one request tool: reads a request's state, stores its reason, or waits for the answer (ADR [bounded-wait-for-a-decision](../decisions/bounded-wait-for-a-decision.md)).

## Invariants

- **One way in: `raiseRequestSync`**, inside the refusal's write transaction. The budget's
  `MissionLogService.recordCall` raises `reset-counter` and `approve-call` through
  `DecideContext.raiseRequest` ([budget-and-mission-logs](budget-and-mission-logs.md));
  `withReachAsk` raises `reach-resource`, `withGrantAsk` raises `grant-action` and the root's
  `add-label`, both through `RequestsRepo.raise`. No tool opens a request.
  The open request of the same (mission, sort, subject) is reused (the subject: the line
  for `reset-counter`; the lines for `grant-action` and, with tool + fingerprint, for
  `approve-call`: an open one listing every line asked is reused, one listing fewer is not; the label
  for `add-label`, the cited type, ref and named account for `reach-resource`). Past
  `DAILY_CAP` (10) requests of the `CAPPED_SORTS` together raised by the mission in the last
  24 hours, none is raised (`capped`): the refusal carries `request_id: null`,
  `request_url: null` and a hint saying so. `reset-counter` and `approve-call` are never
  capped. This module starts from the row. Both raise paths tell the
  devices of every user of the account whose bell is lit after commit, only for a request
  they created, never one found open ([notifications](notifications.md)). Every
  act that moves a request out of `open` (a decision, the expiry, an edit that
  grants or closes it) calls `requestAnswered` after its write: the generic
  addresses of the other users rung hear that someone else answered (never
  who: a notification names nobody); the one who did is not told. A closure as
  moot (below) passes `moot: true`: `dispatch.ts` rings nobody, the waiting agents
  still wake.
- **An approval's "Touches" reads the audit entry of the refused call** (`request-reads.ts`):
  `touches`, each SDK 6 part as the action's catalog label and the resource's name when the
  call was decided (`AuditPart.name`, written by the execution writer `withCallPath`; none
  known: the ref, shortened by `shortRef`); `slices`, the technical form (`touchedOf`: parts as
  `action · ref`, a 5.x call's slices), folded under "Show the technical form" (`Touches` in
  `waiting/request-view.tsx`). A 5.x entry has `touches: null` and shows its slices alone. The
  entry has no secret's name or value, the arguments shown are the masked open copy.
- The usual answer time an agent reads (`usual-answer.ts`) is within working
  hours when it is within those of any user the request rings; the sample is
  every answer of those users on the mission.
- A request touches one account, written when it is dropped
  (`requests.account_id`, from the labels of its lines, `request-account.ts`).
  `RequestReads.answerable()` is the only access check, for every read and
  decision: anyone but an active user of that account gets `forbidden`, existing
  or not; the bell plays no part. A `reach-resource` has no account: `answersRequest`
  (`answerers.ts`) lets in the users of the mission's accounts of the tool's service (not
  revoked) and the mission's creator, always; its inbox rows come from `listOpenReach` /
  `listClosedReach`, filtered the same way. The inbox, the badge, "Waiting for you" and "Answered today" list
  by `AccountBells.accountIdsOf`. A row with no account (the old
  model) is answered by nobody. A resource's sorting is asked only by
  `reach-resource` found in Unsorted, raised at a refused call ([accounts](accounts.md): placement
  and its holds were retired by migration 0078).
- The `forbidden` view says one sentence and nothing else: a user of the account always gets the
  view, so whoever is refused is a stranger guessing ids.
- Who answers is a user (`authorityOf` basis `user`): an account
  whose plugin is not registered has no authority, so nobody answers it.
- `approvalView()`, and the `add-label` and `reach-resource` branches of `view()`, are the only callers of
  `RequestsRepo.getArguments`, after `answerable()`; the arguments are in no summary,
  event, audit entry, log or `decision_json`.
- **The agent's reason** is `requests.reason` (1 to 1000 characters), written by
  `RequestsRepo.setReason` only, the last replacing the one before; each write appends one
  `request-reason-added` audit entry (`after: { mission_id, replaced }`, never the text). No
  raise path writes one: the agent gives it afterwards with `vaubaan__request` and a `reason`.
  `setReason` writes only on an open request of the mission that has not expired, inside its
  transaction, so a decision or the expiry landing just before the write leaves the request as
  answered; otherwise the tool answers `reason_added: false`. A request of another mission reads `unknown-request` before
  any write.
- The approval view shows `shownArguments()` (`masked-arguments.ts`): the plugin's
  `secretArguments` masked first, then every string over `LONG_VALUE_CHARACTERS` (4096), at any
  depth, cut to `[<size>, sha256:<12 hex>] <first 200 characters>…`. Never applied to what is
  sealed, fingerprinted or replayed. The `add-label` view shows them the same way; no other
  view (inbox, home) does.
- `requestUrl()` builds both the URL a refusal carries and the route that
  answers it.
- `effectiveState()` reads an overdue request as `expired`: no reader depends
  on the sweeper's punctuality.
- Only a yes to `add-label` or to `reach-resource` found in a label changes a mission (it adds
  the label); a yes to `grant-action` changes a label's rights, a yes to `reach-resource` found
  in Unsorted the account's rules: both are a sorting
  write of the user who answered (`AccountSortingService.prepare`, run **inside** the decide
  transaction as a savepoint, then `finish` after commit: the
  `account-sorting-changed` audit), so the first answer settles it and a sorting saved
  meanwhile refuses the yes (`sorting-changed`), never half-writes it. Audit acts
  `action-request-granted` / `reach-request-granted` (`sort-request-granted` stays readable). A no changes nothing. An edit of the
  mission never answers a request. A claim is answered by a reset of the claimed line's counter for
  the current period, a new end of the mission, or a refusal; nothing gives back a
  chosen number of calls. A reset lowers counters without touching the audit and
  records the credits in its event: `countersAgreeWithAudit` checks
  `counted + credited == audited`. The `budget-extended` entries and `extend-quota`
  decisions written before stay readable as history; no answer writes them any more.
- An approval is keyed on tool **and** fingerprint, and is consumed only when
  the whole replayed call is allowed.
- A request is about `(holding, risk)` lines (`request_lines`, migration 0029): a
  claim, its one line; an approval request, the gated line of each holding
  the call was judged against; `grant-action`, each missing action in the label its part
  landed in (`risk_id`/`label_id` columns: the first line). `add-label`,
  `reach-resource` and `sort-resource` have none and no `risk_id` (NULL since 0077). A claim granted acts on
  those lines only. A caller giving only risk ids (`riskId`/`riskIds`) gets each risk
  in every holding accepting it.
- **The lines are what a request asks.** A request's `riskId`/`riskIds` are read off
  its lines (`requestRiskIdsOf`); the stored `risk_id`/`risk_ids_json` only when no
  line is left. A migration that renames a permission rewrites `request_lines` and
  nothing else (0051): the request page, the grant and a closing event then read the
  new id.
- **Migration 0077 rewrote every request into a sort** (data mapping in its header): claims
  → `reset-counter`, approval requests → `approve-call`, label requests → `add-label`,
  requests for an account → deleted, one-call permission requests → `grant-action`, the open
  ones closed `expired` with their arguments erased (no yes for one call exists any more).
  The stored refusals (`permission_refusals`, `permission_refusal_lines`) and
  `permission_requests` are dropped; a reason is copied onto its request. An unused one-call
  approval bound to a holder is expired, never widened to every holder; `approvals.holder`
  is dropped. Events: `request_kind` → `request_sort`. The dry-run report
  (`report-0077.ts`) stops when a kept request or an open one is lost.

## Traps

- `own()` runs before the transaction (async repositories); the synchronous
  `apply` re-reads the mission's stored status inside
  `BEGIN IMMEDIATE`, so a yes never lands on a mission revoked meanwhile.
- Bearers are refused on `/r/*` and `/api/requests` even with a valid cookie:
  an executor holding its human's cookie cannot answer for itself.
- Only `/r/*` is rate-limited, per address: a flood never blocks a signed-in
  user. Without `trusted_proxies` every caller shares one key.
- A wait is woken only through `requestAnswered`: the composition root wraps
  `notifications.events` so that event also calls `RequestWatch.answered`, and
  every module gets the wrapped events. A new act that answers a request must
  emit `requestAnswered`, or a waiting agent sees it only at its next 15 s
  read. An expiry nobody announces is seen the same way, or at once when the
  wait's sleep is cut at `expiresAt`.
- The usual answer time (`usual-answer.ts`) is read after the decision
  transaction, for an `approval-required` refusal and for an open request in
  `vaubaan__request`; a failure to read it
  drops the hint, never the refusal. `answeredOf` keeps only grants and
  refusals of claims and approval requests: `mission-changed` closures write a
  `refused` row with the editor as `decided_by_user_id`, so they are filtered on
  `decision_json.resolution`, not on the state. No saved working hours: the
  default is read in UTC, never the browser's zone (the Settings form only
  offers it).
- A replay needing more gated risks than the open request lists opens a new
  request; one is never widened beyond what the page showed.
- Removing a permission from a mission closes its open claims and approval
  requests in the edit's transaction (`mission-changed`); other sorts stay open.
- **Moot** (spec §3.2 "Requests the edit makes moot are closed with that reason"). There is no
  fifth state: a moot request is `refused` with `decision_json.resolution = 'moot'` and a
  mission log `request` event `reason: 'moot'`. Two ways in, both writing nothing else:
  (1) a mission edit, a restore included (`missions/edit.ts`, `closeHeldLabelRequests`), closes
  in its transaction every open `add-label` of the mission whose label the mission holds after
  the edit (a `reach-resource` never: its answerer reads `reached` instead); they count in `closedRequests` (the event's "N requests closed", the audit's
  `requests_closed`), `decided_by_user_id` is the editor; (2) a yes to `add-label` whose label
  is already in the mission (`label-decision.ts`, re-read with `missionNow()` inside the decide
  transaction, so an edit landing meanwhile also makes it moot): no judgement, no
  `writeAccounts`, no version, audit act `request-refused` with `resolution: 'moot'`; the yes
  answers `ok` with the request, and a second yes finding it moot answers the same, so the page
  never shows an error. It is **not an answer**: no grant, nobody rung (`moot: true`), the pages
  read the resolution before the state (status "no longer needed", never "refused";
  `REQUEST_WORDS.moot` / `mootSentence`), and `vaubaan__request`'s hint tells the agent the
  label is there: replay the call. A yes on a label dropped again between the page read and the
  transaction is refused `edit-refused` ("answer again"). "Answered today" still counts a moot
  request among the refused, as it does a `mission-changed` one.
- **One more action** (spec §3.3 bis). `withGrantAsk` (`execution/grant-ask.ts`) wraps the
  risk stage: on a deny naming missing risks (never on the instance's own resources) it raises
  **one** `grant-action` listing a line for every missing action of every refused label
  (`missing_by_set`, which gateway-core's parts judge sets on every `action-not-granted`, one
  entry per refused label; holding id == label id). A call reaching several labels (a merge
  reads the head in `work` and writes `main` in `protected`; a release creates on the root and
  reads `main`) is asked for whether one or several of its labels refused it. A label of a line
  deleted between the judgement and the raise: nothing asked. The refusal carries
  `request_id`, `request_url` and `label` (the **first** line's label; the hint names every
  line); the pipeline then leaves `LABEL_USERS_GRANT` out (kept for denies without a request:
  root not picked, uncovered call). The page (`GrantActionView.lines`) shows every line with its
  label's other missions; the yes takes one limit, period and ask per line, posted as `quota`,
  `period_seconds`, `gate` for the first and `quota_1`, `period_seconds_1`, `gate_1`… after it
  (`grantFieldName`, `lib/labels/rights.ts`; default: the plugin's default line), written in
  **one** sorting save (`SortingRequests.prepareGrant`), for every mission holding those labels.
  `decision_json` and the `action-request-granted` audit carry `lines` (label, risk, right of
  each). No approval ever covers a missing risk: an approval is bound to mission, tool and
  fingerprint.
- **Reach this resource** (spec §3.3 bis, §3.4; P852 option B). `withReachAsk`
  (`execution/reach-ask.ts`) wraps the resource stage, outside the ceiling: on
  `label-not-in-mission` it raises `reach-resource` with `cited` (type and ref the call gave)
  and `accountId` only when the agent named the account (`vaubaan_account`), plus tool,
  fingerprint and sealed arguments. It reads nothing of where the resource is: a label the
  mission does not pick, Unsorted, an account the mission does not hold, no account at all and
  a resource of the instance itself all get the same refusal and the same request, so the
  agent learns no fact of a resource it does not reach. The one exception: a ref a call of
  **this** mission created and whose discovery has not run (`awaitingDiscovery`) gets
  `JUST_CREATED_SENTENCE` and no request. A mission holding no account of the tool's service
  raises nothing: the refusal is the mission's alone (`noAccountOfService`).
- **The finding is the answerer's** (`RequestReads.reachFindingOf`), recomputed at every read
  and at the yes, on that user's own accounts of the service only: `instance` (a self
  resource: refuse only), `reached` (the mission already reaches it: "already reached by this
  mission", a yes marks it granted and writes nothing, the person's own accounts offered for
  rediscovery aside), `label` (a yes adds that label, and its account if the mission does not
  hold it), `unsorted` (a yes writes an exact rule into the label picked), `not-found` (refuse
  only). A user who does not use the account holding it reads exactly the page of a resource
  that does not exist: the integration and e2e tests compare both screens. A yes with nothing
  to grant answers `nothing-to-grant`. Edges: `tests/integration/requests/reach-resource*.test.ts`.
- **Where it looks, in order** (`findReach`, `reach-finding.ts`): the account the agent named alone (`request.accountId`; a
  reader who does not use it reads `not-found`); else the reader's accounts the mission holds
  (a `reached` on any of them wins over the first found), then the others. Several others
  listing it give `choose`: every candidate offered, none picked. Every yes form posts
  `account_id`, and `decideReachRequest` (`picked`) matches it against the search run again:
  missing on a `choose`, or not a candidate, answers `invalid-account` and writes nothing.
  `SortingRequests.findOnAccounts` returns every account listing the ref, in the order given:
  the trap was taking the first, in the store's account order.
- **Who says yes to a label** (`add-label`, or `reach-resource` found in a label): a user of the label's account (`answerable`, as for any
  request) who also **reaches the mission** (`RequestReads.reachesMission`, the store's
  `reaches`: a user of each of its accounts). Anyone else of the account reads it and may
  refuse; their yes is refused `cannot-reach-mission`, and the page shows the yes disabled
  with one sentence (`LabelView.can_grant`). `account_joins` says the yes brings the account,
  after which a user of the mission who is not a user of it no longer reaches the mission
  (nothing written for that: reach is derived at every check).
- A yes to a label request is never judged here: `decideLabelRequest` asks
  `MissionService.judgeLabelGrant`, which runs the edit judgement (`judgeEdit` under the
  answering user's `issuanceContext`) on the mission plus that label (and its account). The store then writes
  it with the edit's own `writeAccounts`, inside the decide transaction, only while the
  mission's revision is the judged one, and stamps the version `permission-request`, authored
  by the user who answered. Audit act `label-request-granted` (`reach-request-granted` for a
  reach). The edges are `tests/integration/requests/reach-resource.test.ts`.
- **No request for an account as such.** An account comes with a label of it, asked for by
  calling on its resource (above); with no such request, the agent tells the human which
  service and why (`ACCOUNT_REQUEST_LINE` in the kit). The audit act
  `account-request-granted` stays readable as history.
- An approval request has two answers: approve this call, or refuse. No answer opens a
  gate: the gate is the label's (ADR
  [each-label-carries-its-rights-a-mission-picks-labels](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)),
  set to auto by a user of the account.
- Pages word options from `resolution` and problem codes, never from the
  server's `label` / `consequence` strings.

## Debug

- **403 on `/r/…` for the right person** → not a user of the request's
  account any more (a bell turned off never causes it), or `requests.account_id` is NULL (a request of the old
  model); or a bootstrap session. Creating the mission is not enough.
- **429 on `/r/…` for everybody** → `trusted_proxies` empty.
- **`invalid-expiry` on a later date than shown** → another decision extended
  it meanwhile. **`invalid-amount`** → more than the current period consumed.
- **`sorting-changed` on a yes to `grant-action` / `reach-resource` in Unsorted** → someone saved the
  account's rules between the page and the answer; reload.
- **A `label-not-in-mission` or `action-not-granted` refusal with `request_url: null`** → the mission raised its
  ten capped requests in the last 24 hours, or holds no account of the tool's service, or
  created that resource itself and its discovery has not run.
- **`nothing-to-grant` on a yes to `reach-resource`** → the answering user found it on none of
  their accounts, or it is the instance's own; another user of the account holding it may answer.
- **Replay still `approval-required` after a grant** → other arguments or
  tool (refusal `fingerprint` vs `approvals.fingerprint`), approval expired
  (10 min default) or consumed, or a gated risk it does not list.
- **`countersAgreeWithAudit` mismatch** → read the period's `reset` /
  `extension` event and its `details.credits`.
- **A gate reads `approval` but calls pass** → the label's right reads `auto` now: an
  user changed it (the audit holds the change).
