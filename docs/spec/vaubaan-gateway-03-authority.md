---
title: Vaubaan Gateway spec §3 — Authority — the chain
status: draft
---

# Vaubaan Gateway spec — §3 Authority — the chain

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §3").

## 3. Authority — the chain

### 3.1 The chain

> **Changed 2026-12-13 (accepted):** the account's labels carry the rights; a mission only
> picks accounts and labels
> ([each-label-carries-its-rights-a-mission-picks-labels](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)).

```
Account owners             sort the resources into labels by ordered rules,
   │                       give each label its rights and quotas, name the validators
   │ share (the whole account: the target becomes an owner)
   ▼
Owner (user or group)       may issue missions on the account
   │ issues a mission (accounts, then labels within each)
   ▼
Mission (a long-lived role) reaches the labels it picked, with the labels' rights;
   │                        keeps its own counters against the labels' quotas
   │ presented by every agent of the mission
   ▼
Executor(s)                 one token per holder (each may expire), the mission's counters, optional agent label
```

- **A mission is a long-lived role**, «Maintain production» or «Build new features outside
  finance», written as the accounts and labels it picks ("outside finance": the payment account
  not picked, or its `finance` label left out). It has no end unless its creator sets one; the
  labels' quotas restart each period; its tokens, one per holder, may each expire, be replaced or be
  revoked without touching it.
- **The rights are the label's.** Each label of an account carries its authorization: per action
  (a `RiskId` of the account's risk catalog, qualified where the catalog qualifies it), accepted or
  not, gate `auto` or `approval`, a quota with its period and a rate limit (§3.2). A mission never
  sets, widens or narrows them. Every mission holding a label reads the same rights, and an
  owner's change to them applies from the next call to all of them.
- **Ordered rules, disjoint labels.** An account's rules are an ordered list, like a firewall's:
  the first rule whose conditions match a resource's name puts it in that rule's label, and later
  rules are ignored for it, so no resource is in two labels. A rule is boolean: one operator, AND
  or OR, over its conditions, each a glob on the name, any of them negated by `!` (`feat/*` AND
  `!feat/legacy`); there are no parentheses, a harder case being two ordered rules. A resource
  given by hand is an exact-name rule. Each resource shows the rule
  that caught it, and a rule shadowed by earlier ones (it catches nothing) is flagged. Moving a
  rule shows, before saving, which resources change label.
- **"No label"** holds every resource no rule reaches. It grants nothing, not even a read: a call
  on it is refused `resource-not-in-mission`, naming the resource and saying no rule labels it.
- **Root** is the built-in label of every account, closed by default and shown under the
  plugin's word for the account ("account", "whole repository", "team"): it holds what names no
  item at the grant level, creating a resource, the lists the gateway answers and the tools
  touching no account data. On GitHub, one account is one repository, its labels sort branches,
  and the repository-wide tools (pull requests, issues, CI runs, secrets, releases, tags) are in
  root, "whole repository". Each action group of a plugin sits at root or at one grant level, and
  a label offers the groups of its level only (risk model §4.7).
- **A fresh account allows nothing** until an owner writes a label and opens rights on it.
- **Future resources.** Each rule says what becomes of a resource it matches once it is saved (one
  discovered later, or created through the gateway): `auto`, in the label at once; `never`, it
  stays in "no label"; `approval`, it stays in "no label" until a validator answers a request
  ("put staging-api in staging?", §3.4). A resource the gateway sees created is placed by the rules
  as soon as the creating call returns.
- **Enumeration.** A mission records the labels it picked, as a list: a label added to the account
  later does not join it. A label's rights are an explicit list of actions; a risk added to the
  risk catalog later is refused on every label until an owner accepts it there.
- **One share is enough, and a share makes an owner.** A share passes on the whole account, all or
  nothing: its target may issue missions on it, edit its labels, rules and rights, name its
  validators and share it further. Reconnecting, transferring and deleting stay the connecting
  owner's ([a-share-gives-the-whole-connection](../decisions/a-share-gives-the-whole-connection.md)).
- **Several accounts of one service in a mission**, each picked with its labels. A call runs with
  **the account holding the resource it names**, or the account the agent names (`vaubaan_account`,
  §4.1); a call that names neither while two accounts of its service could serve it is refused
  `account-ambiguous` (§4.1), never sent to one of them by default; so is a call naming resources
  of two of them.
- **Resource selection.** A call is placed, when it is made, in the one label its resource is in
  then. A call on a label the mission did not pick, or on "no label", is refused
  `resource-not-in-mission` before any risk is evaluated; the refusal carries a reference for a
  request (§3.3 bis). A call whose resource moved to another label is judged on the new one.
- **The instance's own resources** — what hosts or runs the instance (where the plugin can tell, or
  as the operator lists in the configuration) — are never mission resources: in no label, a call
  citing one refused `resource-not-in-mission`, and the account page says why; on an account that
  hosts the instance, a tool that cannot be bound to one resource is refused
  ([self-resources-never-reachable-by-a-mission](../decisions/self-resources-never-reachable-by-a-mission.md)).

### 3.2 The label's rights and quotas

A label's rights are complete only with a gate, a quota, a period and a rate limit for every
accepted action: an owner cannot save one without them.

- **Unit.** One action = one allowed call touching the `RiskId`. A call touching N risks decrements
  N counters of the mission; a refused call decrements nothing.
- **Quota and period.** Actions per period, set together on the label for each action, always a
  number: no infinite quota. Each mission counts against it on its own: two missions on one label
  each have the whole quota. At zero the action is `exhausted` for that mission until the label's
  next period or a granted claim.
- **Rate limit.** Per action on the label, bounded by the risk catalog's per-minute ceiling
  ([gateway-risk-model](./gateway-risk-model.md) §4bis).
- **Gate.** `auto` passes within the quota; `approval` asks a validator for each call (§3.5). The
  gate is the label's only: no mission changes it, and no answer opens it for a period.
- **Macro-actions and trust levels fill a label**
  ([macro-actions-and-trust-levels-prefill-the-policy](../decisions/macro-actions-and-trust-levels-prefill-the-policy.md)).
  An owner ticks macro-actions on a label, each at a trust level; the label's lines are pre-filled
  from each risk's row, then edited one by one. The stored rights never reference a macro-action or
  a trust level.
- **Editing a label.** Any owner edits a label's rights, its rules and its name at any time; the
  edit is checked like a save, applies from the next call to every mission holding the label, and
  is one administrative act carrying before and after and the missions it reached.
  Consumed stays consumed; a quota lowered below what a mission consumed leaves the action
  `exhausted` for it until the next period; an action removed is refused from the next decision.
  Requests the edit makes moot are closed with that reason.
- **Editing a mission**
  ([mission-editable-after-issuance](../decisions/mission-editable-after-issuance.md)). The creator
  may edit a mission while it is not revoked or orphaned — never an agent: name, expiry, members,
  accounts and the labels picked within each. The edit applies at once to the same tokens, mission
  log and counters.
- **One count per mission**, however many agents or tokens.

### 3.3 The mission log and the counters

- Born on the first call with the mission's token.
- Holds, per label, `RiskId` and the label's period, the actions consumed; the remainder is
  computed without re-reading the audit.
- Period rollover is computed on read, never by a background task.
- The mission log is the truth for the counters, the audit for what happened; they must agree (§10).

### 3.3 bis Asking for more: a label, an account, one call

Nothing a mission asks for changes a label. Three refusals carry a reference (valid 15 minutes,
bound to the authenticated mission and token) the agent may ask with, saying why the task needs it
([permission-request-asked-by-the-agent](../decisions/permission-request-asked-by-the-agent.md));
the justification is marked as the agent's text. Each request goes to the validators of the
account it touches (§3.6).

- **One more label or account.** A call refused `resource-not-in-mission` because its resource is
  in a label, or an account, the mission did not pick: the request names that label or account,
  as the gateway reads it off the refused resource, never as the agent says. A yes adds it to the
  mission with the label's rights, judged as the creator's own edit adding it would be, under the
  creator's authority at that moment, with no check of its own; the mission's history records
  the change under the validator's name. A no changes nothing. "No label" and the instance's own
  resources cannot be asked for: the refusal says an owner sorts the first into a label.
- **One more account of a service.** An agent that needs an account its mission does not hold
  asks by the service's id and a reason (`vaubaan__request_account`), never by account: it
  cannot know which exist. Whatever exists, it reads the same answer, "request sent", with no
  reference. The request goes to the validators of the accounts of that service the mission's
  creator can use now and the mission does not hold; with none, nobody sees it and nobody is
  told. A validator answers on one of those accounts: a yes adds it to the mission with the
  label they pick, judged as the creator's own edit, the history naming the validator; "no
  label" and the instance's own resources are never offered. A no changes nothing.
- **One action for one call.** A call refused `risk-not-accepted` because its label does not
  accept an action (a force push on a protected branch): the request shows the tool and its
  arguments as an approval request does (§3.5). A yes gives a single-use approval bound to
  `(mission, holder, tool, argument fingerprint)`, covering the missing actions of that call only; the
  label is unchanged, and the call still counts against the quotas of what the label accepts.
- An answer never executes the call; the agent retries, identically for a single call.
- An open request with the same mission, holder and subject (the refusal, or the service asked
  for) is reused; a used reference returns its existing request, even after a decision. At most
  ten new such requests per mission per rolling 24 hours, a request for an account included,
  whether or not anyone receives it.

### 3.4 Requests to the validators — the claim

Claims and approval requests are automatic: the gateway refuses the call, drops a request in the
inboxes of the account's validators and puts its URL in the refusal. The executor or its human
forwards the URL.

- The request page requires a sign-in and checks the user is a **validator of the account** the
  request touches (§3.6); anyone else is refused, a member of the mission included.
- The validator sees the mission log, the action, the label, the mission's other remainders on it,
  and chooses: reset the period, give back part of what the period consumed, extend the mission's
  expiry, or refuse. **A claim is about one action of one label, and so is its answer**; it never
  changes the label's quota. A larger quota is an owner's edit of the label (§3.2); repeated claims
  on one label are shown to its owners as a hint to raise it or relabel the resource.
- The claim produces an event; the token does not change; the executor replays. A refused or expired
  claim leaves the action `exhausted` for that mission until the next period.
- **Placing a new resource.** Under a rule set to `approval` (§3.1), a validator answers "put this
  resource in this label?"; a yes places it, a no leaves it in "no label". Either answer is an
  administrative act of the account.

### 3.5 Requests to the validators — the approval

- A call touching an action gated `approval` on its label is refused `approval-required` with the
  URL of an approval request; nothing executes, nothing is held. A call touching several gated
  actions makes **one request** listing them all
  ([one-approval-request-covers-the-call](../decisions/one-approval-request-covers-the-call.md)).
- The request shows the tool, the **arguments in clear**, the label and its actions touched, the
  mission's remainders — an argument the plugin declares secret is shown as a short fingerprint
  ([secret-arguments-masked-in-the-approval-view](../decisions/secret-arguments-masked-in-the-approval-view.md)),
  and any value too long to read (a few thousand characters, such as a whole file) is shown as its
  size, a short fingerprint and its first characters: display only, the approval and the replay
  bind the whole value.
  Arguments are kept encrypted for the request's lifetime, then erased; only their fingerprint stays
  in the audit.
- A grant produces an approval bound to `(mission, tool, argument fingerprint)`, covering only the
  actions the request listed, single-use, valid a short configured time from the grant. The
  executor replays **identically**; arguments different by one byte ask again.
- There is no opening of a gate for the rest of a period: a gate changes only by an owner's edit of
  the label.
- The gate does not replace the quota: an approved action counts against the mission's counter.
- All requests share the inbox, sign-in, states and expiry delay; an unanswered approval request
  expires like a claim, its arguments erased then. A request on an orphaned mission cannot be
  granted and expires on the same delay.

### 3.6 Validators

- **By default every owner of an account is a validator** of the requests touching it, the people
  it is shared with included. The first answer settles a request; one yes is enough.
- **Owners may narrow the validators** of an account to some of its owners (the payment expert for
  the Stripe account). The others keep every right of an owner and stop receiving that account's
  requests. A validator is always an owner: one who loses the account stops being a validator,
  and an account left with none goes back to all its owners.
- **A request reaches only the validators of the account it touches**: a claim, an approval
  request, a one-call request and a placement on that account's labels; for one more label, the
  validators of its account; for one more account of a service, the validators of each account
  of that service the creator can use now and the mission does not hold. The audit names who answered.

Every refusal calling for more goes to a validator: `budget-exhausted` through a claim,
`approval-required` through an approval request, `risk-not-accepted` through a one-call request,
`resource-not-in-mission` through a request for a label or an account. A lasting change is an
owner's edit of the label.
