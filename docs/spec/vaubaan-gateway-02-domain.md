---
title: Vaubaan Gateway spec §2 — Domain
status: draft
---

# Vaubaan Gateway spec — §2 Domain

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §2").

## 2. Domain

### 2.1 Hierarchy

```
Instance                          (one company, one trust domain; administered outside the model)
├── Configuration                 (sign-in providers, master key, telemetry, public URL)
├── Users[]                       (people only; no group in the model)
├── Plugins[]                     (resource types from root, actions per type, parts(call), rate ceilings)
├── Accounts[]                    (one service, one key; users[] ≥ 1; bells per user, ≥ 1 lit)
│     ├── Resources[]             (a tree: the root resource is the account; each of one type)
│     ├── Rules[]                 (per type, ordered; first match wins; condition on rule fields)
│     └── Labels[]                (per type, a partition; built in: Unsorted, no rights;
│                                  rights: action → (limit, period, ask))
├── Missions[]                    (a set of labels from mixed accounts; no rights; no expiry)
│     ├── Tokens[]                (a name each; expires_at?)
│     └── Mission log?            (events[]; counters per label, action and period) ── Requests[]
└── Audit                         (append-only; one record per call)
```

### 2.2 Definitions

- Several accounts may exist for one service; a GitHub key reaches one repository, so one account is
  one repository.
- A user is added to an account by any of its users, and removes themself or another (A1). Adding a
  user gives the whole account; there is no partial access.
- A mission is the leaf of the authority chain: no parent or child mission. It is a **long-lived
  role** («Maintain production», «Build new features outside finance»), expressed by the labels it
  picks ("outside finance": no label of the payment account, or not its `finance` label). It has no
  end date; limits restart on their labels' recurring periods; nothing extends it.
- A user **reaches** a mission when they are a user of every account its labels come from: they see
  it, edit it, make and revoke its tokens and revoke it. A user who lacks one sees it greyed out,
  with the accounts they miss. A user adds to a mission only labels of accounts they are a user of.
- A token is revealed once when made, and rotated, revoked or given an expiry on its own: a role's
  long-term safety lies in its tokens, never in the mission ending.

### 2.3 States

**Account**: `active` → `expired` (the service rejected the key and refresh failed) → `active` once
a user reconnects it; `revoked` by a user, terminal; `without-user` while no active user is left.

- `expired`: every call through it fails `account-unavailable` until reconnected.
- `revoked`: its labels leave every mission that holds them, and the missions keep serving through
  their other labels. Revoking erases the key and, where the service offers it, withdraws the grant
  there; the interface says whether it was withdrawn, must be removed by hand, or failed, and keeps
  saying it. Local revocation never waits on the service.
- `without-user`: no active user is left on it (the last one was deactivated by an administrator).
  It is unusable: calls through it fail `account-unavailable` and its requests ring nobody. It is
  listed on the administration page until an administrator gives it a user, the one act of
  administration on an account.

**Never alone** (invariant 5) bounds what users do, never administration:

- A user cannot leave an account, or be removed from it, while they are its last user; the screen
  says to add someone first.
- A user cannot turn off the last lit bell of an account; they turn someone else's on first.
- When the only user with a lit bell leaves, the bell turns on for every remaining user.
- Deactivating a user is never blocked; an account it leaves with no user becomes `without-user`.

A **Vaubaan account** (host account) has one user, its person; it is never given another, has
nothing to reconnect, follows its person (their deactivation stops what its missions do, their
reactivation brings it back) and is disconnected like any account.

**Mission**: `active` → `revoked` by any user who reaches it, terminal. A mission whose labels all
left (their accounts revoked, the labels deleted) holds nothing and refuses every call until a user
adds a label or revokes it. Whether a call's limit is reached is a counter's state, not the
mission's.

**Token**: `active` → `revoked` (by a user who reaches the mission, or replaced) | `expired` (its
optional expiry passed). A token keeps working when the user who made it loses access (A3).

**User**: `active` ⇄ `deactivated` by an administrator. A deactivated user holds nothing from the
next check: sign-in refused, web sessions over, counted as no user and no bell on their accounts.
Reactivation restores the status and the accounts they were a user of.

**Request**: `open` → `granted` | `refused` | `expired` (unanswered after a configured delay). What
a grant does follows from its sort (§3.4); none executes a call. Each is answered by a user of the
account it touches.

### 2.4 The cross-cutting invariant — "the executor never sees a service credential"

- The executor authenticates with its token, never a service credential.
- The gateway mints or decrypts in memory an ephemeral upstream credential, uses it, releases it.
  The same for git through the git remote (§4.1 ter): the token is the password, the gateway
  presents the account's key upstream, neither crosses (invariant 8).
- **No exception:** no tool hands the agent a service token, short-lived or not (owner decision of
  2026-10-31); work that needs one goes through the gateway, as git does through its remote.
- **A read link, never a service's write link.** A tool may answer with a link that reads one stored
  object for a bounded time (a signed or presigned read URL), as an action of its own: it opens
  that object, not the account. No tool answers with a link that writes signed by the service (a
  presigned upload or put URL): it acts as the service's key until it expires (owner decision P997
  of 2026-12-29).
- **The gateway's own upload link.** A tool may answer with a link of the gateway that writes one
  object, once, within 15 minutes and the size the call announced (§4.1 quinquies; owner decision
  P1001 of 2026-12-29): the gateway holds the service's key and streams the body, decided and
  counted when the link was made, audited when it is used.
- An exfiltrated token reaches the mission's labels with their rights, within the mission's
  counters, until it expires or is revoked; the audit names the token, and revoking it leaves the
  mission's other tokens working.
- An exfiltrated token of a mission holding a Vaubaan account issues missions on the accounts its
  person is a user of, within the rights of the labels that mission holds on the Vaubaan account,
  until it expires or is revoked; every mission so issued is visible to that person and marked as
  prepared by that mission, and none carries a Vaubaan account.
- **A key may come in, never go out.** An agent may hand the gateway a service key it holds, to
  connect an account in the name of the Vaubaan account's person (§4.1 quater): from its shell, read from a file, never
  through a tool's arguments, so the key never passes through the model. The gateway never answers
  with it. The same exfiltrated key of a mission holding a Vaubaan account can then also connect
  accounts in that person's name, each audited with that mission.
