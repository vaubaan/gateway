---
title: Authority — owners, shares, groups, orphaned missions, unowned accounts
tracks:
  - apps/gateway/src/server/authority/
  - apps/gateway/src/server/shares/
  - apps/gateway/src/lib/authority/
  - apps/gateway/src/server/groups/
  - apps/gateway/src/server/accounts/ownership.ts
  - apps/gateway/src/server/execution/admission.ts
  - apps/gateway/src/server/auth/login.ts
  - apps/gateway/tests/unit/structural/authority-not-snapshotted.test.ts
last_reviewed: 2026-12-07
---

# Authority — handbook

How the gateway answers "what may this user accept on this account, now?", and what follows
when the answer changes. Spec: [vaubaan-gateway](../spec/vaubaan-gateway.md) §2.3, §3.1, §7.3,
§11.2. ADRs:
[orphaned-missions-and-ownerless-connections](../decisions/orphaned-missions-and-ownerless-connections.md),
[operator-deactivates-a-user](../decisions/operator-deactivates-a-user.md),
[mission-members-and-per-holder-tokens](../decisions/mission-members-and-per-holder-tokens.md),
[a-share-gives-the-whole-connection](../decisions/a-share-gives-the-whole-connection.md).

## Start here

- [`authority-service.ts`](../../apps/gateway/src/server/authority/authority-service.ts) —
  `authorityOf` (issuance), `gapsOf` (the cheap re-check on every door request).
- [`mission-grounds.ts`](../../apps/gateway/src/server/authority/mission-grounds.ts) — derives
  `orphaned` and lost parts; the watches that audit a change.
- [`catalog-authority.ts`](../../apps/gateway/src/lib/authority/catalog-authority.ts) — the
  enumeration and monotonicity rules everything reuses (browser-safe).
- [`shares/service.ts`](../../apps/gateway/src/server/shares/service.ts),
  [`accounts/ownership.ts`](../../apps/gateway/src/server/accounts/ownership.ts) — shares,
  transfer, ownerless, reassign.

## Invariants

- **Authority is never stored or cached**: computed from the user's status, current group
  memberships and active shares at each call; never read from the web session.
  `authority-not-snapshotted.test.ts` holds it.
- `orphaned` is derived on every read, never stored; a record from `store.missions` carries the
  stored status. A new reader goes through `grounds.inspect` / `derive` and is classified in
  `MISSION_READERS`, or the structural test fails.
- A new basis of authority goes into both `authorityOf` and `gapsOf`.
- A share carries no risk list: through any active share the beneficiary holds the account's
  full live catalog, as its owner does (`authorityOf` basis `share`); `gapsOf` only asks whether an
  owner basis or an active share reaches the creator. So a share lost is the only share-related
  orphan cause (`access-withdrawn`); there is no "narrowed" verdict. Sharing again to a target that
  already holds an active share stores and audits nothing.
- The beneficiary only uses the account: reconnect, share further, transfer and disconnect go
  through the owner checks of `AccountService`, which answer a beneficiary "not found".
- The verdict is about the creator alone: a member's own shares or groups never orphan or
  restore a mission.
- `ownerActRefusal` is the one statement of "a revoked or unowned account takes no owner act".
- `unowned` is stored; only the operator's `reassign` clears it (a member rejoining does not).

## Traps

- With nothing stored, "this act orphaned that mission" is a difference of two verdicts: an act
  that can remove or return authority takes `watchAccount` / `MembershipSettler.watch` before
  and settles in a `finally` after its write. A forgotten watch loses an audit entry, never the
  state. Classify the act in `tests/integration/audit/admin-mutations.test.ts`.
- Two settlers may see the same change: `settle` writes through `appendUnlessLatest`, so the
  first one is named and the other writes nothing. Only the settler whose entry was written
  tells the creator that the mission is orphaned or lost an account
  ([notifications](notifications.md)).
- Known gap (`// single-process only` above `watch()`): an act undone by another before it settles
  leaves a `mission-restored` with no `mission-orphaned` before it. A change no service watched (a
  database repair) has no entry.
- A share that would restore missions is confirmed in the HTTP handler (`share-confirm:` in the
  `SessionStore`, forecast again at post); `ShareService.share()` called from code restores
  without asking.
- `reactivate` reruns the deactivation's closings before restoring the status, so a user never
  returns holding what a half-failed deactivation left open.
- The admin rule counts only a membership claimed by the designated group's own sign-in provider;
  a claim whose name a local group or a group of another sign-in provider holds is skipped (log
  `group claim collides with a local group or a group of another sign-in provider`).

## Debug

- **`mission-inactive` / `orphaned`** → `/missions/<id>` shows cause, account and uncovered
  risks; the `missions` row says `active`, do not look there. `mission-orphaned` names the act.
- **Should be back and is not** → an active share of that account must reach the creator; a
  group reaches the creator only once `groupsOf` lists it (IdP groups change at sign-in).
  `account-revoked` never ends.
- **An account vanished from its owners' list** → it is `unowned` (log
  `account has no owner left`); see `/accounts#without-owner`.
- **A sign-in orphaned missions** → the claims dropped a group; the next sign-in with it restores
  them.
