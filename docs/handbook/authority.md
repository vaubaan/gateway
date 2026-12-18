---
title: Authority — account users, orphaned missions, accounts without user
tracks:
  - apps/gateway/src/server/authority/
  - apps/gateway/src/lib/authority/
  - apps/gateway/src/server/groups/
  - apps/gateway/src/server/accounts/ownership.ts
  - apps/gateway/src/server/store/repositories/account-users.ts
  - apps/gateway/src/server/execution/admission.ts
  - apps/gateway/src/server/auth/login.ts
  - apps/gateway/tests/unit/structural/authority-not-snapshotted.test.ts
last_reviewed: 2026-12-17
---

# Authority — handbook

How the gateway answers "what may this user accept on this account, now?", and what follows
when the answer changes. Spec: [vaubaan-gateway](../spec/vaubaan-gateway.md) §2.3, §3.1, §7.3,
§11.2. ADRs:
[an-account-has-users-all-equals-and-without-user-is-derived](../decisions/an-account-has-users-all-equals-and-without-user-is-derived.md),
[orphaned-missions-are-derived-and-lost-per-account](../decisions/orphaned-missions-are-derived-and-lost-per-account.md),
[operator-deactivates-a-user](../decisions/operator-deactivates-a-user.md),
[mission-members-and-per-holder-tokens](../decisions/mission-members-and-per-holder-tokens.md).

## Start here

- [`authority-service.ts`](../../apps/gateway/src/server/authority/authority-service.ts) —
  `authorityOf` (issuance), `gapsOf` (the cheap re-check on every door request).
- [`mission-grounds.ts`](../../apps/gateway/src/server/authority/mission-grounds.ts) — derives
  `orphaned` and lost parts; the watches that audit a change.
- [`catalog-authority.ts`](../../apps/gateway/src/lib/authority/catalog-authority.ts) — the
  enumeration and monotonicity rules everything reuses (browser-safe).
- [`accounts/ownership.ts`](../../apps/gateway/src/server/accounts/ownership.ts) — the acts on an
  account's users: add, remove, leave, and an administrator's give-user;
  [`account-users.ts`](../../apps/gateway/src/server/store/repositories/account-users.ts) — the
  rows, the last-user guard and the derived "without user" list.
- [`membership.ts`](../../apps/gateway/src/server/authority/membership.ts) — what a deactivation or
  a reactivation settles.

## Invariants

- **Authority is never stored or cached**: computed from the user's status and the account's
  `account_users` rows at each call; never read from the web session. Groups give nothing on an
  account (spec D5): only the admin rule reads them.
  `authority-not-snapshotted.test.ts` holds it.
- `orphaned` is derived on every read, never stored; a record from `store.missions` carries the
  stored status. A new reader goes through `grounds.inspect` / `derive` and is classified in
  `MISSION_READERS`, or the structural test fails.
- A new basis of authority goes into both `authorityOf` and `gapsOf`.
- One level: every active user holds the account's full live catalog (`authorityOf` basis
  `user`) and every act on it; `gapsOf` only asks whether the creator is still an active user. A
  user removed is the only user-related orphan cause (`access-withdrawn`). Adding a person who is
  already a user stores and audits nothing.
- A deactivated user keeps their rows and counts as none; reactivated, they are a user again
  with nothing to restore. "Without user" (no active user left) is derived by
  `AccountUsersRepo.withoutUser`, never stored; the Vaubaan (`host`) account is never listed.
- The last active user can neither leave nor be removed (`last-user`); deactivation is never
  refused for it. Only an administrator's `giveUser` brings a user to an account without one.
- The verdict is about the creator alone: a member's own accounts or groups never orphan or
  restore a mission.
- `userActRefusal` is the one statement of "a revoked account takes no act of its users".

## Traps

- With nothing stored, "this act orphaned that mission" is a difference of two verdicts: an act
  that can remove or return authority (remove, leave, give-user, revoke, deactivate, reactivate)
  takes `watchAccount` / `MembershipSettler.watch` before
  and settles in a `finally` after its write. A forgotten watch loses an audit entry, never the
  state. Classify the act in `tests/integration/audit/admin-mutations.test.ts`.
- Two settlers may see the same change: `settle` writes through `appendUnlessLatest`, so the
  first one is named and the other writes nothing. Only the settler whose entry was written
  tells the creator that the mission is orphaned or lost an account
  ([notifications](notifications.md)).
- Known gap (`// single-process only` above `watch()`): an act undone by another before it settles
  leaves a `mission-restored` with no `mission-orphaned` before it. A change no service watched (a
  database repair) has no entry.
- `reactivate` reruns the deactivation's closings before restoring the status, so a user never
  returns holding what a half-failed deactivation left open.
- The admin rule counts only a membership claimed by the designated group's own sign-in provider;
  a claim whose name a local group or a group of another sign-in provider holds is skipped (log
  `group claim collides with a local group or a group of another sign-in provider`).

## Debug

- **`mission-inactive` / `orphaned`** → `/missions/<id>` shows cause, account and uncovered
  risks; the `missions` row says `active`, do not look there. `mission-orphaned` names the act.
- **Should be back and is not** → the creator must be an active user of that account again
  (`account_users`, and `users.status`); a group never brings anyone back. `account-revoked`
  never ends.
- **An account nobody can act on** → no active user is left on it: it is listed on
  `/admin#without-user`, where an administrator gives it a user. Its missions keep serving
  through their other accounts; the door refuses this one `account-unavailable` (`without-user`).
