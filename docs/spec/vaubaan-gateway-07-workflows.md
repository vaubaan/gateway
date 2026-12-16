---
title: Vaubaan Gateway spec §7 — Workflows
status: draft
---

# Vaubaan Gateway spec — §7 Workflows

Part of the [Vaubaan Gateway spec](vaubaan-gateway.md); section numbers are the ones the code and the docs cite ("spec §7").

## 7. Workflows

> **Changed 2026-12-13 (accepted):** rights on the account's labels, missions as long-lived
> roles, validators per account ([each-label-carries-its-rights-a-mission-picks-labels](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)).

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

The upgrade that brings the labels' rights (§0 Label, Rights) is optimistic, so nobody's work
stops: each label gets, per action, the most permissive gate and the highest quota the missions
holding it had; the account's labels and patterns become its ordered rules, each taking `auto`
for future resources, the old "Never in the same mission" rules being dropped; resources no rule
reaches go to "no label"; GitHub's repository-wide calls are opened in root;
every mission keeps its accounts and the labels it held, and loses its named items, trust levels
and gates. Then the operator who runs the move reads its **report of what was left open**, per account and
per mission: actions running freely that cannot be repaired or are costly to undo, open root
labels, rules on `auto`, rights a merge raised, the fallback accepted; tightening any of it is an
owner's edit on the account page.

The upgrade that brings the resource tree from root runs at the first start, after the move
above when the store still needs it, and takes nothing away. The built-in "account" becomes root.
"Open" folds into root, which takes for each action the wider of the two rights. A mission that
held "open" with rights picks root, so no call it made before is refused. A permission split in
two by its plugin keeps its rights under both ids. The operator reads a report of every mission
the upgrade widened, and a second start changes nothing.

### 7.2 Connect an account

A user picks a service and lands on the one place that authorizes it
([one-place-to-authorize-services-token-first](../decisions/one-place-to-authorize-services-token-first.md)):
a key the person makes and pastes whenever the service allows one, with a guide derived from the
plugin (each step's menu path at the service highlighted, and a screenshot with its provenance on
the one hard screen when the plugin declares one); else the service's own sign-in, through a client the gateway registered or through the
broker that serves the service (§4.2, Administration › OAuth brokers); a service no broker serves reads
"not configured", with the way to Settings for an administrator. A pasted
token is checked before it is stored, never shown back, its expiry warned 14 days ahead. An account
connected a way its plugin no longer offers runs nothing until its owner reconnects it, keeping
resources and shares.

Connecting goes on in two steps: the rules first — a preset of the plugin, picked and then
edited, or written from nothing — in order, sorting the resources into labels
(what no rule reaches shown in "no label"), then each label's rights, macro-actions at a trust
level then adjusted line by line (§0 Rule, Label, Rights). Nothing is set in advance and nothing
is allowed until a label has rights: a preset's labels start closed. The validators are all the owners until someone narrows them.

Every new connection goes through these two steps, a person's first account like any other; the
last one leads to the account's page. Nothing fills a mission in for a connected account: the first
mission starts, like any other, from "New mission": the account's page offers it, with that account
picked and nothing else chosen, and the home offers it to someone who has none.

### 7.3 Share an account

An owner picks a person or team; the account is shared whole and the target becomes an owner: it
sees the account under "Shared with you", edits its rules, labels, rights and validators, and may
share it on. When the share would ground orphaned missions again, it is made only once the person
sharing confirmed their list. Sharing again to someone who already holds the account changes nothing.

### 7.4 Create a mission

A mission is a long-lived role, «Maintain production» or «Build new features outside finance».
The creator adds the accounts the role needs and, within each, unticks the labels it leaves out
(every label is ticked by default); no end unless set, for a truly one-off role. Then "Create
mission", with no confirmation (the accounts and labels are what is sent and checked again); the
key is revealed once with the setup kit.

After the key is shown, the page waits for the first call made with that key and says what became of it,
with no reload: the agent is connected (it listed its tools), then its first call was allowed,
waits for a validator's yes, or arrived and was refused, with the reason in one sentence and the
way to the mission's activity. A refusal is never announced as a plain arrival.

### 7.4 bis Edit a mission

The role grew: the creator adds an account or a label and saves; the agent keeps its key and
mission log, and its next call sees the edited mission. What an agent may do on a label is changed
on the label, by an owner, for every mission holding it.

### 7.4 ter Restore a version

An edit went wrong: the creator opens the mission's History, reads what each version changed,
and restores the one that worked; it becomes the newest version, within the accounts they still own,
and the agent's next call sees it, with the same key.

### 7.5 Execute

The first call creates the mission log; every allowed call is placed in its resource's label,
decrements the mission's counters of the touched risks on that label, and is audited.

### 7.6 Exhaust and claim

`budget-exhausted` carries the claim URL; a validator of the account, notified on their channels,
gives the mission back part of its count for the period or refuses, and the agent replays. A quota
that is too low is raised on the label by an owner, or the resource relabelled, not answered each
period.

### 7.7 Approve an action

`approval-required` carries the request URL; a validator of the account, notified on their
channels, opens the request page, reads tool and arguments and grants; the agent replays the same
call.

### 7.7 bis Ask for more

The agent needs a label or an account its mission did not pick, or one action its label does not
accept (a force push on production): it asks with the refusal's reference and a reason. A
validator of the account says yes or no; a yes adds the label or the account to the mission, or
lets that one call run once, identical. A resource a rule set to `approval` matched waits in
"no label" until a validator places it.

### 7.8 Revoke, rotate, expire

A role lives long; its keys do not have to. The creator gives a key an expiry, replaces it, or
revokes it, without touching the mission; a teammate's key stops when they leave. The creator
stops a mission when the role ends. An owner removing an access or disconnecting an account takes
that account from the missions using it; those left with nothing become `orphaned`. The mission
page says which account it lost and whether it returns.

### 7.9 Work with several agents

An orchestrator hands its sub-agents its MCP configuration as is; each may set its agent label.

### 7.9 bis Work on a mission as a team

The creator adds teammates
([mission-members-and-per-holder-tokens](../decisions/mission-members-and-per-holder-tokens.md));
each generates their own key, and every call is attributed to its holder. A machine without an
account gets a machine key. A teammate who leaves loses their key at once.

### 7.10 Have an agent prepare a mission

A user connects their Vaubaan account (one click), creates the platform management mission the
account page offers (prefilled in the creation form with that account's labels) and gives its
key to their agent. The agent reads the accounts, their labels and rights, previews, issues —
asking first where the label of the Vaubaan account says so. The new mission appears under the user's name, marked as prepared by the
platform mission; it never holds a Vaubaan account.

### 7.11 Update a plugin

A service changes its API overnight; every call of that plugin fails upstream. The agent sees the
service's error and says so; nothing is counted against the budget. The mission's holder reads in
Activity that the calls fail at the service, not at the policy, and has nothing to change. The
plugin's author publishes a new version through the catalog; an advisory names it when the fix is
a security one. The administrator learns it in Administration › Plugins from the versions feed and
chooses the moment: Update on the plugin's row, or Update all when several are behind, and one
confirmation (nothing to type for a version Vaubaan signed). The version starts on trial and the
previous one keeps serving by itself if it does not load; a plugin opted into automatic security patches does the same alone and
notifies the administrators, and a pinned plugin changes when the operator changes the directory.
Missions, accounts, labels, their rights and the audit are untouched. The agent replays the call. Either it
runs, or the new version classifies it under a permission the label does not accept and the call
is refused, an owner accepting it on the label or a validator letting that one call run (§3.3 bis), or the
service now wants another grant and the account runs nothing until its owner reconnects it
(§7.2). A version never reaches an instance without an administrator's choice, and neither a newer nor
an older version ever widens what a mission may do.
