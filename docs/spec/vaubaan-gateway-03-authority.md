---
title: Vaubaan Gateway spec §3 — Authority — the chain
status: draft
---

# Vaubaan Gateway spec — §3 Authority — the chain

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §3").

## 3. Authority — the chain

### 3.1 The chain

```
Plugin                     declares the tree of resource types from root, the actions on each type,
   │                       and splits each call into parts
   ▼
Users of an account        sort its resources into labels with ordered rules, one type per label,
   │                       and give each label its rights; any of them, as equals
   ▼
Mission                    a set of labels from mixed accounts; no rights; its own counters
   │ opened by
   ▼
Token                      a name and a mission; presented by an agent
```

- **One decision.** A call passes when every part lands in a label of the mission that allows its
  action, within the mission's counter for that label and action, approved when the right asks:

  ```
  allow(call, mission) =
    for every (r, a) in parts(call), with L = label(r):
        L ≠ Unsorted
    and L in labels(mission)
    and a in rights(L)
    and count(mission, L, a) < limit(L, a)
    and (not ask(L, a) or approved(call))
  ```

  One refused part refuses the whole call, and nothing reaches the service. The first condition
  that fails, in this order, names the refusal and the sort of its request (§3.4). The plugin's
  part of it and the conditions are in [gateway-risk-model](./gateway-risk-model.md) §1.

- **The rights are the label's.** A mission never sets, widens or narrows them. Every mission
  holding a label reads the same rights, and a user's change to them applies from the next call to
  all of them.
- **Ordered rules, one type per label.** An account's rules are an ordered list per resource type,
  like a firewall's: the first rule whose conditions match a resource puts it in that rule's label,
  and later rules are ignored for it, so every resource is in exactly one label of its type. A rule
  catches only resources of its label's type. Each resource shows the rule that caught it; moving a
  rule shows, before saving, which resources change label.
- **Unsorted** holds every resource of a type no rule matches, a new one included, and carries no
  rights: a call on it is refused and asks to sort it.
- **A fresh account allows nothing** until a user gives a label rights. The plugin's default rules,
  written at connection, sort without allowing.
- **New resources.** A resource discovered later, or created through the gateway, is placed by the
  rules as soon as it is known (a created one as soon as its creating call returns); one no rule
  matches lands in Unsorted.
- **Enumeration.** A mission records the labels it picked, as a list: a label added to an account
  later does not join it. A label's rights are an explicit list of actions; an action a plugin adds
  later is in no right until a user grants it.
- **Labels from mixed accounts.** A mission may hold labels of several accounts, of one service or
  several. A call runs with **the account of the resources its parts name**, or the account the
  agent names (`vaubaan_account`, §4.1); a call that names neither while two accounts of its service
  could serve it, or names resources of two accounts, is answered `account-ambiguous` (§4.1), never
  sent to one of them by default.
- **Placed at call time.** A part is judged on the label its resource is in when the call is made;
  a resource moved since is judged on its new label. Nothing is written into a mission when a
  resource appears or moves.
- **The instance's own resources** — what hosts or runs the instance (where the plugin can tell, or
  as the operator lists in the configuration) — are in no label and never reachable by a mission;
  the account page says why; on an account that hosts the instance, a tool that cannot be bound to
  one resource is refused
  ([self-resources-never-reachable-by-a-mission](../decisions/self-resources-never-reachable-by-a-mission.md)).

### 3.2 The label's rights and limits

A right is complete only with a limit and its period and the ask, for every action it allows: a
user cannot save one without them.

- **Unit.** One count = one allowed call with a part of that action on that label. A call with
  several parts on one label and action counts once for it; a refused call counts nothing.
- **Limit and period.** Calls per period, set together on the label for each action, always a
  number: no infinite limit. Each mission counts on its own (invariant 4): two missions holding one
  label each have the whole limit. At the limit, that mission's calls of that action on that label
  are refused until the next period or a granted "reset the counter".
- **Ask.** No: the call passes within the limit. Yes: each call is approved by a user of the account
  before it runs (§3.5). The ask is the label's only: no mission changes it, and no answer opens it
  for a period. An approved call still counts against the limit.
- **Templates fill a label.** Careful, Trusting and Autonomous write a label's rights from each
  action's row (risk model §4.6), then edited one by one. Nothing stores which template was used.
- **Default limits** come from the plugin's use cases run on its demo data: a busy day's volume
  plus headroom that shrinks as the action gets harder to undo (risk model §4.6).
- **The rate ceiling is the plugin's.** A plugin may declare, per action, how fast any account may
  call it, to protect the service's API. No user sets it. A call over the ceiling is answered
  `rate-limited` with `retry_after_seconds`: outside the four refusals, it opens no request, counts
  nothing against the limit and leaves its audit record (invariant 9).
- **Editing a label.** Any user of the account edits a label's rights, its rules and its name at any
  time; the edit is checked like a save, applies from the next call to every mission holding the
  label, and is one act carrying before and after and the missions it reached. Consumed stays
  consumed; a limit lowered below what a mission consumed leaves the action at its limit for it
  until the next period; an action removed is refused from the next decision. Requests the edit
  makes moot are closed with that reason.
- **Editing a mission**
  ([mission-editable-after-issuance](../decisions/mission-editable-after-issuance.md)). Any user who
  reaches a mission may edit it while it is not revoked — never an agent: name and labels. The edit
  applies at once to the same tokens, mission log and counters.
- **One count per mission**, however many agents or tokens.

### 3.3 The mission log and the counters

- Born on the first call with one of the mission's tokens.
- Holds, per label, action and the label's period, the calls counted; the remainder is computed
  without re-reading the audit.
- Period rollover is computed on read, never by a background task.
- The mission log is the truth for the counters, the audit for what happened; they must agree (§10).

### 3.3 bis Asking for more: one request

There is one way to ask: a request. **A refused call raises at most one request** (invariant 6),
and the condition that failed decides its sort, so the agent never chooses. The refusal carries
the request's URL, which the agent hands to its person; an open request with the same mission,
sort and subject is reused rather than raised again.

- **One tool.** The agent follows its request with one tool, `vaubaan__request`: given the
  request, it reads its state, adds the agent's reason (marked as the agent's text), or waits for
  the answer up to a delay it chooses under the instance's ceiling (§4.1). There is no claim, no
  permission request, no placement, no account request and no rule proposal; a label of an account
  the mission does not hold is asked for by calling on its resource through an account of its
  service the mission holds, and adding it brings its account. A mission holding no account of
  the tool's service is told so, whatever the call names, and nothing is asked.
- An answer never executes the call; the agent sends it again, identically for an approved call.
- **A call reaching several labels** (a merge reads its head in one label and writes its base in
  another; a release acts on the root and reads a branch) and refused because actions are not in
  the rights of one or more of them raises one "grant this action" listing each missing action
  in the label its part landed in. The user answering sees every label and action asked, sets a
  right for each, and one yes grants them all.
- At most ten new requests of the sorts "reach this resource" and "grant this action" per mission
  per rolling 24 hours; a refusal past that raises none and says so.
- **Nothing of a resource the mission does not reach** reaches the agent
  ([a-refused-resource-raises-one-reach-request-telling-nothing-of-it](../decisions/a-refused-resource-raises-one-reach-request-telling-nothing-of-it.md)):
  in a label the mission does not hold, in Unsorted, on an account the mission does not hold, or
  listed by no account, the call gets the same refusal and raises the same "reach this resource",
  which carries only the type and the ref the agent gave and the account it named, if any. The
  gateway looks for the resource when the request is answered, never when it is raised; the
  request is never closed because nothing was found, and the agent reads only pending, granted or
  refused of it. A resource a call of the same mission created, before discovery reads it, is the
  one exception: the refusal says so and asks nothing. A call naming no resource, on an account
  of the mission whose root the mission does not hold, raises "add this label" for that root.
- The instance's own resources cannot be granted.

### 3.4 The sorts

| Failed condition                         | Request sort        | What a grant does                                                                                                     |
| ---------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| The resource is not reached              | Reach this resource | In Unsorted: a rule places it in a label of its type, the user picking which; in a label: the label joins the mission |
| The account's root is not in the mission | Add this label      | The root joins the mission                                                                                            |
| The action is not in the label's rights  | Grant this action   | The label gains the right, for every mission that holds it                                                            |
| The limit is reached                     | Reset the counter   | This mission's counter of that label and action restarts for the period                                               |
| The right asks first                     | Approve this call   | This exact call passes once (§3.5)                                                                                    |

- A request names what the gateway read off the refused part — the label, the action — never what
  the agent says; "reach this resource" alone names the type and the ref the agent gave, and is
  resolved when answered.
- **Reach this resource** shows the person answering where the resource is on their own accounts
  of the service, never on another's: the label to add or Unsorted to sort, with grant; a
  resource the mission already reaches, with a rediscovery of their accounts; otherwise "not found
  on your accounts", or "a resource of this instance: it cannot be granted", refuse alone. It is
  looked for on the account the agent named alone, if it named one; otherwise on the person's
  accounts the mission holds first, then on their others, each of which is offered when several
  list it, none picked for them: the yes touches the one they pick, checked again when it arrives.
- **Sorting a resource** writes an ordinary rule (an exact-name rule by default); the user may write
  a broader one instead. The resource lands where the rules put it, which may still not be in the
  mission.
- **Adding a label**, the root's or a resource's, is judged as an edit of the mission by the user answering; the mission's
  History records it under their name. Its account joins the mission with it; users who are not
  users of that account no longer reach the mission.
- **Grant this action** shows the label's other missions, which the new right reaches too; the user
  sets its limit, period and ask. A request listing several labels and actions shows each, with
  its label's other missions, and takes a limit, period and ask for each.
- **Reset the counter** is about one action of one label for one mission, and so is its answer; it
  never changes the label's limit. A larger limit is a user's edit of the label (§3.2); repeated
  resets on one label are shown to its users as a hint to raise it or move the resource.
- A refused or expired request changes nothing.

### 3.5 Approving a call

- A part whose right asks makes the call refused `approval-required` with the URL of an "approve
  this call" request; nothing executes, nothing is held. A call with several such parts makes **one
  request** listing them all
  ([one-approval-request-covers-the-call](../decisions/one-approval-request-covers-the-call.md)).
- The request shows the tool, the **arguments in clear**, each part with its label and action, and
  the mission's remainders — an argument the plugin declares secret is shown as a short fingerprint
  ([secret-arguments-masked-in-the-approval-view](../decisions/secret-arguments-masked-in-the-approval-view.md)),
  and any value too long to read (a few thousand characters, such as a whole file) is shown as its
  size, a short fingerprint and its first characters: display only, the approval and the replay
  bind the whole value. Arguments are kept encrypted for the request's lifetime, then erased; only
  their fingerprint stays in the audit.
- A grant produces an approval bound to `(mission, tool, argument fingerprint)`, covering only the
  parts the request listed, single-use, valid a short configured time from the grant. The agent
  sends the call again **identically**; arguments different by one byte ask again.
- All requests share the inbox, sign-in, states and expiry delay; an unanswered request expires,
  its arguments erased then.

### 3.6 Who answers: the users of the account, and the bell

- **Any user of the account answers** a request on it (invariant 7): the account of the part that
  failed. "Reach this resource" belongs to the mission: the users of every account of its service
  in the mission answer it, and the mission's creator always may. The first answer settles it;
  one yes is enough. The audit names who answered.
- **The bell.** Each user has a bell per account. A request rings every user of its account whose
  bell is on. Anyone mutes or lights their own bell with one click on the account; the last user
  with a lit bell cannot mute it before lighting someone else's (§2.3).
- A user who is not a user of the account reads one sentence and nothing of the request, a user who
  reaches the mission included.
- A lasting change is a user's edit of the label or of the rules, never an answer that outlives its
  request.
