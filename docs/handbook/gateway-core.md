---
title: Gateway core
tracks:
  - packages/gateway-core/src/
  - packages/gateway-core/package.json
  - packages/shared/src/domain.ts
  - packages/shared/src/refusal.ts
  - packages/shared/src/risk.ts
last_reviewed: 2026-12-21
---

# Gateway core — handbook

`@vaubaan/gateway-core`: typed refusals, the audit entry, the mission context
and the call pipeline whose stages the application fills
([execution-door](execution-door.md),
[budget-and-mission-logs](budget-and-mission-logs.md), the store, the plugins). Spec:
[gateway-risk-model](../spec/gateway-risk-model.md) §8, §12;
[vaubaan-gateway](../spec/vaubaan-gateway.md) §4.1, §8.

## Start here

- [`pipeline.ts`](../../packages/gateway-core/src/pipeline.ts) — doors, stage order, `CallOutcome`, what a rejection stores.
- [`errors.ts`](../../packages/gateway-core/src/errors.ts) — the `Refusal` union and `refuse.*` builders.
- [`parts-gateway.ts`](../../packages/gateway-core/src/parts-gateway.ts) — the plugin splits the call into parts, each part goes to the holding of its resource, each holding allows or denies its parts (`evaluatePartsForHoldings`); the only decision path since step 17 of lot 7.
- [`fingerprint.ts`](../../packages/gateway-core/src/fingerprint.ts) — the one argument hash.

## Invariants

- **The barrel names the public API** (`src/index.ts`, no `export *`, **[inv: named-package-barrels]**): a name the other packages need is added there on purpose; the package's own tests import from the module.
- No transport, store or service here: the package depends only on
  `@vaubaan/shared`, `@vaubaan/policy-engine` and the SDK 6 members of the
  plugin SDK (`parts`, `resourceTypes`, `actions`). Domain types are defined once in `@vaubaan/shared`.
- The policy's `risk_id`s are the accepted risks: no separate field that could
  diverge.
- A refusal is data returned by the pipeline, never an exception. Wording is
  keyed by status, so a new status fails to compile until it has its sentence.
- Every path writes exactly one audit entry, a throwing decision stage
  included; an `AuditWriter` must not swallow failures, and a failed write
  propagates even after a successful forward.
- The resource check runs before any risk; a refusal at any stage never
  reaches the budget or the upstream.
- `fingerprintArguments` binds the audit's `arguments_hash`, approval
  requests, approvals and the `approval-required` refusal: one value joins
  them.
- `rejected()` requires the stored text: a reason a plugin or stage wrote goes
  through `auditReason`; only `HOST_BUILT` reasons are stored as they are.
- Bytes (`bytes.ts`) are counted only in `forward`: `request_bytes` and
  `response_bytes` on an allowed call's entry, `request_bytes` alone on a
  `failed` one, nothing on a refused or rejected one. The door's `CallMeter`
  decides what a byte is (`jsonMeter` by default: arguments and result as
  JSON, UTF-8); a meter that throws counts nothing and never fails the call.

## Traps

- `BearerKind` (what opens a door) is not `CredentialKind` (how an account
  authenticates to its service).
- A stopped mission token (`token-rotated`, `holder-deactivated`, …) is an
  `AuthError` with a reason, not a refusal: one stopped token says nothing
  about the mission, which has one token per holder.
- Canonical JSON writes `null` for `Infinity` and `NaN` (`1e999` parses to
  `Infinity`): `unfaithfulArgument` rejects such a call before anything else,
  so the fingerprint binds what the plugin receives. `-0` and `0` collide and
  are accepted.
- A decision stage (`resource`, `risk`, `budget`) that throws decided nothing:
  the call is rejected and audited with a reason built from stage and error
  class only, never the message (it may quote arguments). The upstream stage
  is not a decision stage.
- `auditReason` replaces argument values in one pass, longest first: a
  sequential replace would re-match inside its placeholders.
- `upstream_error` is always a host-built summary; `upstreamErrorClassName`
  keeps a name only when identifier-shaped, so a free-text name cannot carry a
  message. An allowed call whose service failed stays `allowed`.
- `checkMissionActive` reads the status alone: a mission has no end, only `active` or `revoked`.
- `noEnvResolver` makes label-scoped risks (qualified by a service label) unreachable; the `'unqualified'` mode
  is for catalog tooling and tests, never a host.
- `MemoryCacheClient` stores nothing for a TTL that is not a positive finite
  number (`NaN` would never expire). It is single-process.
- `precheck` (the git remote's listings) records, counts and executes
  nothing; `execute` decides again in full.
- `request_bytes` / `response_bytes` are optional on `CallAuditEntry`: an
  entry built elsewhere (a host tool, a test) may omit them, and the
  store writes `NULL`. A byte count is a fact for Activity's Overview, never a
  limit.
- The four refusals (`FOUR_REFUSALS`, in their order) carry `request_id`, `request_url` (`null`
  when none was raised) and `doc_url` (`refusalDocUrl`: `REFUSALS_PAGE_URL#<code>`); no other
  code carries them. `resource-unsorted` is no longer built (`RECORDED_ONLY_REFUSAL_CODES`):
  only records written before P852 hold it, so a reader types the stored code
  `RecordedRefusalCode`, a writer `RefusalCode`.
- A resource refusal carries no fact of the resource (P852): `labelNotInMission` names an
  account only when the agent named it, and the stage hands what the call cited (`cited`,
  `CitedResource` in `cited.ts`: type and ref as given) beside the refusal, to the record and
  the host's "reach this resource", never into it. A placement deny of the risk gateway is `label-not-in-mission`, the rest
  `action-not-granted`.
- An `action-not-granted` refusal naming missing risks carries the request the host raised
  (`verdict.request`: `request_id`, `request_url`, `label`, its sentence already in the hint);
  without one its hint ends with `LABEL_USERS_GRANT`: a user of the label's account grants the action; no approval ever covers a missing risk
  ([requests](requests.md)).
