---
title: Vaubaan Gateway spec §7 — Workflows
status: draft
---

# Vaubaan Gateway spec — §7 Workflows

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §7").

## 7. Workflows

> States the target model ([the-ideal-model-is-the-reference-target](../decisions/the-ideal-model-is-the-reference-target.md)).

### 7.1 Install an instance

The operator deploys the image with its configuration (§4.3) — one person on their computer runs it
in local mode with one command and no other key, and their setup is two screens: keep the key,
then create their account (email and password), which turns sign-in accounts on, makes them the
administrator and finishes the setup — opens setup with the bootstrap token
(typed, or in a setup link's fragment so it reaches no log), keeps the master key when the instance
generated it, names the first administrator (setup creates a sign-in account, or the admin rule or a
passed sign-in provider test names them), switches a tested sign-in provider on, and **finishes the setup**:
an explicit step, allowed once the key was handed over and an administrator has a way in, that
revokes the bootstrap token.

The desktop app tells the person when a release is out, with its notes and marked when it fixes a
security issue, and installs it only when they accept: the instance stops, the app is replaced and
opens again on the same store, key and accounts. An update that fails leaves the running version in
place; nothing is downloaded without the person's yes.

The upgrade to the target model takes nothing away silently and is read in a report by the operator
who runs it. Two of its rules are product rules:

- **Groups are unfolded into people.** A group that held an account, was given one or answered its
  requests is replaced by its members at that moment: each becomes a user of the account, with a lit
  bell where the group answered. Administrator groups stay (§0, outside the model).
- **A mission that had expired is revoked**, never active again: a mission has no expiry in the
  target.

### 7.2 Connect an account

A user picks a service and lands on the one place that authorizes it
([one-place-to-authorize-services-token-first](../decisions/one-place-to-authorize-services-token-first.md)):
a key the person makes and pastes whenever the service allows one, with a guide derived from the
plugin (each step's menu path at the service highlighted, and a screenshot with its provenance on
the one hard screen when the plugin declares one); else the service's own sign-in, through a client the gateway registered or through the
broker that serves the service (§4.2, Administration › OAuth brokers); a service no broker serves reads
"not configured", with the way to Settings for an administrator. A pasted
token is checked before it is stored, never shown back, its expiry warned 14 days ahead. An account
connected a way its plugin no longer offers runs nothing until a user reconnects it, keeping
resources, labels and users.

Connecting goes on in two steps: the rules first — the plugin's default rules, written at once and
then edited, type by type, in order, sorting the resources into labels (what no rule matches shown
in Unsorted) — then each label's rights, a template picked then adjusted action by action (§0 Rule,
Label, Right). Nothing is allowed until a label has rights: the default rules' labels start with
none. The person who connects is the account's first user, with a lit bell.

Every new connection goes through these two steps, a person's first account like any other; the
last one leads to the account's page. Nothing fills a mission in for a connected account: the first
mission starts, like any other, from "New mission": the account's page offers it, with that
account's labels offered and nothing chosen, and the home offers it to someone who has none.

### 7.3 Add a user to an account

Any user of an account adds a person by email; the account is given whole, and the new user manages
it as an equal: rules, labels, rights, users, and its requests, with a lit bell they may mute. They
now reach every mission whose labels' accounts they are all a user of. A user leaves, or removes
another, unless they are the last one (§2.3).

### 7.4 Create a mission

A mission is a long-lived role, «Maintain production» or «Build new features outside finance». A user
adds the labels the role needs, from the accounts they are a user of; no end. Then "Create mission",
with no confirmation (the labels are what is sent and checked again); a first token, named, is
revealed once with the setup kit.

After the token is shown, the page waits for the first call made with it and says what became of
it, with no reload: the agent is connected (it listed its tools), then its first call was allowed,
waits for a user's yes, or arrived and was refused, with the condition that failed in one sentence
and the way to the mission's activity. A refusal is never announced as a plain arrival.

### 7.4 bis Edit a mission

The role grew: a user who reaches the mission adds a label and saves; the agent keeps its token and
mission log, and its next call sees the edited mission. What an agent may do on a label is changed
on the label, by a user of its account, for every mission holding it.

### 7.4 ter Restore a version

An edit went wrong: a user who reaches the mission opens its History, reads what each version
changed, and restores the one that worked; it becomes the newest version, within the accounts they
are a user of, and the agent's next call sees it, with the same token.

### 7.5 Execute

The first call creates the mission log; every allowed call has its parts placed in their labels,
counts once per label and action on the mission's counters, and is audited.

### 7.6 Reach a limit

`limit-reached` carries the URL of a "reset the counter" request; a user of the account, rung by
their bell, resets that mission's counter for the period or refuses, and the agent sends the call
again. A limit that is too low is raised on the label by a user, or the resource moved by a rule, not
answered each period.

### 7.7 Approve a call

`approval-required` carries the URL of an "approve this call" request; a user of the account, rung
by their bell, opens the request page, reads tool and arguments and approves; the agent sends the
same call again.

### 7.7 bis Ask for more

The agent calls on a resource that is Unsorted, in a label its mission does not hold, or with an
action its label does not grant: the refusal raises the matching request (reach this resource,
grant this action), the first the same wherever the resource is and whether it exists and the agent follows it with its request tool, adding why the task
needs it. A user of the account says yes or no; a yes places the resource, adds the label (and its
account) to the mission, or grants the action on the label for every mission holding it.

### 7.8 Revoke, rotate, expire

A role lives long; its tokens do not have to. Any user who reaches the mission gives a token an
expiry, replaces it, or revokes it, without touching the mission; a token outlives the user who made
it. A user revokes the mission when the role ends. Revoking an account takes its labels from the
missions holding them; the mission page says which labels it lost.

### 7.9 Work with several agents

An orchestrator hands its sub-agents its MCP configuration as is; each may set its agent label.

### 7.9 bis Work on a mission as a team

Everyone who is a user of every account a mission's labels come from reaches it, as equals: nobody
is invited to a mission. Each agent gets a token of its own, named for it, so the activity says
which token did what; a token keeps working when the person who made it leaves.

### 7.10 Have an agent prepare a mission

A user connects their Vaubaan account (one click), creates the platform management mission the
account page offers (prefilled in the creation form with that account's labels) and gives its
token to their agent. The agent reads the accounts, their labels and rights, previews, creates —
asking first where the rights of the Vaubaan account's label say so. The new mission is reached by
the users of its accounts like any other, marked as prepared by the platform mission; it never holds
a label of a Vaubaan account.

### 7.11 Update a plugin

A service changes its API overnight; every call of that plugin fails upstream. The agent sees the
service's error and says so. A user who reaches the mission reads in Activity that the calls fail at
the service, not at the decision, and has nothing to change. The
plugin's author publishes a new version through the catalog; an advisory names it when the fix is
a security one. The administrator learns it in Administration › Plugins from the versions feed and
chooses the moment: Update on the plugin's row, or Update all when several are behind, and one
confirmation (nothing to type for a version Vaubaan signed). The version starts on trial and the
previous one keeps serving by itself if it does not load; a plugin opted into automatic security patches does the same alone and
notifies the administrators, and a pinned plugin changes when the operator changes the directory.
Missions, accounts, labels, their rights and the audit are untouched. The agent sends the call
again. Either it runs, or the new version splits it into an action the label does not grant and the
call is refused `action-not-granted`, a user of the account granting it on the label (§3.4), or the
service now wants another grant and the account runs nothing until a user reconnects it (§7.2). A version never reaches an instance without an administrator's choice, and neither a newer nor
an older version ever widens what a mission may do.
