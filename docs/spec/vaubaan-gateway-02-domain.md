---
title: Vaubaan Gateway spec §2 — Domain
status: draft
---

# Vaubaan Gateway spec — §2 Domain

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §2").

## 2. Domain

> **Changed 2026-12-13 (accepted):** rights on the account's labels, missions as long-lived
> roles ([each-label-carries-its-rights-a-mission-picks-labels](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)).

### 2.1 Hierarchy

```
Instance                          (one company, one trust domain)
├── Configuration                 (sign-in providers, master key, telemetry, public URL)
├── Users[]
├── Groups[]                      (sign-in provider claims or local table)
├── Accounts[]                 (owners: connecting User | Group, and share targets; 1 service; encrypted credentials)
│     ├── Resources[]             (ref; level; service labels; the one label its rules give it)
│     ├── Rules[]                 (ordered; AND | OR over conditions, each maybe negated; future: auto | never | approval)
│     ├── Labels[]                (disjoint; one level; rights: (gate, quota, period, rate limit) per RiskId)
│     │                           (built in: "no label", no rights; root, closed by default)
│     ├── Validators[]            (all owners by default, or some of them)
│     └── Shares[]                (target: User | Group, who becomes an owner)
├── Missions[]                    (a long-lived role; creator: User; labels picked per account; expires_at? rare)
│     ├── Members[], Mission tokens[]  (one per member who generated theirs, plus named tokens; each expires_at?)
│     └── Mission log?            (events[]; counters per label, RiskId and period) ── Requests[]
└── Audit                         (append-only)
```

### 2.2 Definitions

- A user may own accounts, belong to owner groups, receive shares and create missions; group
  membership is resolved at each sign-in, or kept locally.
- Several accounts may exist for one service.
- A share gives the target the whole account and makes it an owner: it issues missions on it,
  edits its rules, labels, rights and validators, shares it further and revokes its shares;
  reconnecting, transferring and disconnecting stay the connecting owner's. It carries no list. A share stands on its
  own: revoking the giver's share leaves the shares they made. There is one
  active share per account and target: sharing again to the same target changes nothing. A
  share to a user who owns the account now (owner, or current member of the owner group) is
  refused (`target-is-owner`); a share to a group, or to a former member, is ordinary.
- A mission is the leaf of the authority chain: no parent or child mission. It is a **long-lived
  role** («Maintain production», «Build new features outside finance»), expressed by the accounts
  and labels it picks ("outside finance": without the payment account, or without its `finance`
  label). It has no end date unless its creator sets one, for a truly one-off case; quotas restart
  on their labels' recurring periods.
- A mission token is revealed once when generated, and rotated, revoked or given an expiry on its
  own: a role's long-term safety lies in its tokens, never in the mission ending.
- A request is open, granted, refused or expired.

### 2.3 States

**Account**: `active` → `expired` (the service rejected the credential and refresh failed) →
`active` once an owner reconnects; `revoked` by an owner, terminal.

- `expired`: every call through it fails `account-unavailable` until reconnected.
- `revoked`: it grounds no authority. Missions carrying it lose that part for good
  (`account-revoked`) and keep serving through their other accounts; one left with none
  becomes `orphaned`
  ([orphaned-missions-and-ownerless-connections](../decisions/orphaned-missions-and-ownerless-connections.md)).
  Nothing takes the lost part's place but an edit or a new mission. Revoking erases the credential
  and, where the service offers it, withdraws the grant there; the interface says whether it was
  withdrawn, must be removed by hand, or failed, and keeps saying it. Local revocation never waits
  on the service.
- `unowned`: its owner group became empty. Missions keep running; nobody can share or reconnect
  until the operator reassigns an owner — the operator's only act on the domain.

A **Vaubaan account** (host account) takes no owner act at all: never shared, transferred or
reassigned, nothing to reconnect; it follows its person (their deactivation stops its missions
through the derived rule, their reactivation brings them back) and is disconnected like any account.

**Share**: `active` → `revoked`, terminal. A mission whose creator then holds nothing on that
account loses its part there, reversibly: it returns when an access covers it again.

**Mission**:

- `active` — the default, for as long as the role exists.
- `exhausted` — per label and risk: the mission's count reached the label's quota for its period;
  calls touching it are refused with the claim URL, others pass.
- `expired` — the optional `expires_at` passed. Terminal unless the creator extends it.
- `orphaned` — none of its accounts serves it (each revoked, or the creator's access withdrawn),
  or the creator was deactivated. Every call is refused. **Derived
  from the creator's current authority, never stored**: when the authority returns, the mission
  serves again, mission log and counters intact. A share that would bring orphaned missions back names
  them to the owner first (§7.3). An orphaned mission may be closed by its creator or, while
  orphaned, by an owner of one of its accounts.
- `revoked` — by the creator, terminal.

**User**: `active` ⇄ `deactivated` by an administrator. A deactivated user holds nothing from the
next check: sign-in refused, web sessions over, member tokens revoked
(`holder-deactivated`; they stay members), removed from every group (an account left without owner
becomes `unowned`), their missions `orphaned`. Reactivation restores the status only: missions whose
authority still stands serve again; sign-in provider groups return at the next sign-in; local groups,
tokens and reassigned accounts do not.

**Request**: `open` → `granted` | `refused` | `expired` (unanswered after a configured delay). A
granted claim produces an extension or reset event on the mission's count; a granted approval
request, or permission request for one call, an approval, consumed by the first identical call or
expired; a granted permission request for a label or an account adds it to the mission; a granted
placement puts the resource in the rule's label. None executes a call or changes a label's rights.
Each is answered by a validator of the account it touches.

### 2.4 The cross-cutting invariant — "the executor never sees a service credential"

- The executor authenticates with its mission token, never a service credential.
- The gateway mints or decrypts in memory an ephemeral upstream credential, uses it, releases it.
  The same for git through the git remote (§4.1 ter): the mission token is the password, the gateway
  presents the service's credential upstream, neither crosses.
- **No exception:** no tool hands the agent a service token, short-lived or not (owner decision of
  2026-10-31); work that needs one goes through the gateway, as git does through its remote.
- An exfiltrated mission token reaches the mission's labels with their rights, within the
  mission's counters, until it expires or is revoked; the audit names its holder, and revoking it
  leaves other holders working.
- An exfiltrated key of a mission holding a Vaubaan account issues missions on the accounts the
  creator owns, within the rights of the labels that mission holds on the Vaubaan account, until
  it expires or is revoked; every mission so issued is
  visible to the creator and marked as prepared by that mission, and none carries a Vaubaan account.
- **A key may come in, never go out.** An agent may hand the gateway a service key it holds, to
  connect an account in its creator's name (§4.1 quater): from its shell, read from a file, never
  through a tool's arguments, so the key never passes through the model. The gateway never answers
  with it. The same exfiltrated key of a mission holding a Vaubaan account can then also connect
  accounts in the creator's name, each audited with that mission.
