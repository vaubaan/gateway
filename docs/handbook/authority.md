---
title: Authority — account users, lost accounts, accounts without user
tracks:
  - apps/gateway/src/server/authority/
  - apps/gateway/src/lib/authority/
  - apps/gateway/src/server/groups/
  - apps/gateway/src/server/accounts/ownership.ts
  - apps/gateway/src/server/store/repositories/account-users.ts
  - apps/gateway/src/server/store/reach.ts
  - apps/gateway/src/server/execution/admission.ts
  - apps/gateway/src/server/auth/login.ts
  - apps/gateway/tests/unit/structural/authority-not-snapshotted.test.ts
last_reviewed: 2026-12-19
---

# Authority — handbook

How the gateway answers "what may this user accept on this account, now?", and what follows
when the answer changes. Spec: [vaubaan-gateway](../spec/vaubaan-gateway.md) §2.2, §2.3, §3.1,
§7.3, §11.2. ADRs:
[an-account-has-users-all-equals-and-without-user-is-derived](../decisions/an-account-has-users-all-equals-and-without-user-is-derived.md),
[a-lost-account-is-lost-for-its-part-of-a-mission](../decisions/a-lost-account-is-lost-for-its-part-of-a-mission.md),
[operator-deactivates-a-user](../decisions/operator-deactivates-a-user.md),
[a-mission-is-reached-through-its-accounts-and-a-token-is-a-name](../decisions/a-mission-is-reached-through-its-accounts-and-a-token-is-a-name.md).

## Start here

- [`authority-service.ts`](../../apps/gateway/src/server/authority/authority-service.ts) —
  `authorityOf`: what a user may accept on an account (issuance, an edit, a label grant).
- [`mission-grounds.ts`](../../apps/gateway/src/server/authority/mission-grounds.ts) — derives
  the lost parts of a mission (`account-revoked`, `account-missing`); `watchAccount` audits a
  revocation.
- [`store/reach.ts`](../../apps/gateway/src/server/store/reach.ts) — the one statement of who
  reaches a mission (`reaches`, `accountsMissed`, `missionsReachedBy` for SQL).
- [`catalog-authority.ts`](../../apps/gateway/src/lib/authority/catalog-authority.ts) — the
  explicit ids of a catalog entry, as the catalog view enumerates them (browser-safe).
- [`accounts/ownership.ts`](../../apps/gateway/src/server/accounts/ownership.ts) — the acts on an
  account's users: add, remove, leave, and an administrator's give-user;
  [`account-users.ts`](../../apps/gateway/src/server/store/repositories/account-users.ts) — the
  rows, the last-user guard and the derived "without user" list.

## Invariants

- **Authority and reach are never stored or cached**: computed from the user's status and the
  accounts' `account_users` rows at each question; never read from the web session. Groups give
  nothing on an account (spec D5): only the admin rule reads them.
  `authority-not-snapshotted.test.ts` holds it (invariant `mission-access-derived`).
- One level: every active user may accept every action of the account's plugin and every act
  on it (`authorityOf` basis `user`; the answer lists no permission). Adding a person who is already a user stores and audits nothing.
- **No person's change touches a mission or a token** (A3): removing, deactivating or losing a
  user at the IdP only changes who reaches the missions that hold the account. Only a revoked or
  missing account takes a part from a mission, for good. No mission is ever read `orphaned`.
- A label grant (an edit, a yes to a request) is judged under the authority of the human who
  decides, never the creator's; the creator is information only.
- A deactivated user keeps their rows and counts as none; reactivated, they are a user again
  with nothing to restore. "Without user" (no active user left) is derived by
  `AccountUsersRepo.withoutUser`, never stored; the Vaubaan (`host`) account is never listed.
- The last active user can neither leave nor be removed (`last-user`); deactivation is never
  refused for it. Only an administrator's `giveUser` brings a user to an account without one.
- `userActRefusal` is the one statement of "a revoked account takes no act of its users".

## Traps

- With nothing stored, "this revocation took a part from that mission" is a difference of two
  readings: `revoke` takes `watchAccount` before and settles in a `finally` after its write. A
  forgotten watch loses an audit entry, never the state. Classify a new act in
  `tests/integration/audit/admin-mutations.test.ts`.
- `settle` writes through `appendUnlessLatest` (among `mission-account-lost` /
  `mission-account-restored`): two acts recorded in the same millisecond on one mission write one
  entry. Only the settler whose entry was written tells the creator
  ([notifications](notifications.md)).
- `reactivate` reruns the deactivation's closings (groups) before restoring the status, so a user
  never returns holding what a half-failed deactivation left open.
- The admin rule counts only a membership claimed by the designated group's own sign-in provider;
  a claim whose name a local group or a group of another sign-in provider holds is skipped (log
  `group claim collides with a local group or a group of another sign-in provider`).

## Debug

- **A person no longer sees a mission** → they are not an active user of one of its accounts
  (`account_users`, `users.status`); the Missions page lists it under "Missions you cannot
  reach" with the accounts they miss. A group never brings anyone in.
- **`label-not-in-mission` with `allowed_resources` empty on a call** → that account was
  disconnected (its labels left the mission, no request; `account-revoked` is a loss cause, never a refusal
  code since migration 0076): `/missions/<id>` shows the lost card; it never comes back. `mission-account-lost` names the act.
- **An account nobody can act on** → no active user is left on it: it is listed on
  `/admin#without-user`, where an administrator gives it a user. Its missions keep serving
  through their other accounts; the door refuses this one `account-unavailable` (`without-user`).
