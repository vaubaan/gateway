---
title: Each label of an account carries its rights and quotas; a mission only picks accounts and labels
status: accepted
date: 2026-12-13
author: Renaud Pelissier
---

# Each label of an account carries its rights and quotas; a mission only picks accounts and labels

## Context

Today the account carries no risk: every mission sets its own trust levels, gates and quotas per
label or named item, and an item may carry several labels, so a call can fall under several
policies and the strictest wins. The same merge on the same branch then runs freely in one mission
and asks first in the next, as if one agent deserved more trust than another. The owners judge a
risk by looking at the resource, not at the agent, and want that judgement made once.

## Decision

An account sorts its resources into labels by an ordered list of rules, like a firewall: the first
rule that matches a resource's name puts it in that rule's label, so no resource is in two labels.
Each label carries its authorization: which actions, `auto` or `approval` for each, and a quota
with its period per action. "No label" grants nothing, not even a read. A mission is a long-lived
role («Maintain production», «Build new features outside finance»): it picks accounts, then labels
within them, has no end unless one is set, and sets nothing about risk or quotas; it keeps its own
counters against the labels' quotas, which restart each period, and its safety over time lies in
its per-holder tokens, each of which may expire, be replaced or be revoked. Every request a mission raises is
answered by a validator of the account it touches: by default any of its owners, one yes enough.

## Consequences

- A call is decided on the one label its resource is in, read at call time; a call naming
  resources of several labels (a pull request from dev into prod, a page moved between spaces)
  needs each label to accept its action, the strictest gate applies and every quota is counted. A rule is boolean:
  one operator, AND or OR, over its conditions; a condition is a **field** and a glob on it, which
  `!` negates (`name` `feat/*` AND `!feat/legacy`); no parentheses, a harder case being two ordered
  rules. The plugin declares the fields a condition may use: always the name field, in the
  service's word (name, path, domain…), plus typed fields it knows (Supabase `type` main or
  preview, Stripe `mode`, the `niveau` of Brevo, Resend and GitHub organisation, whose grants hold
  two levels, one label holding resources of both; Railway's environment, now its grant). Presets
  are written with these fields. A
  resource given by hand is an exact-name rule. Each resource shows the rule that caught it, and a
  rule shadowed by earlier ones is flagged.
  Each rule says what becomes of a resource it matches later: `auto`, `never` (it stays in "no
  label") or `approval` (a validator is asked to put it there). Any owner edits labels, rules and
  rights; the change applies from the next call to every mission and is audited. A mission picks
  a label by its identity, never its name: editing its rules in place or renaming it keeps every
  mission that picks it, and only deleting it takes it out of them (amendment 2026-12-14).
  The ordered rule list is the centre of the account page, before labels and rights.
- A plugin may declare **rule presets** for its common cases (GitHub: `main` OR `release/*` →
  prod, the rest → dev; Vercel by environment; Stripe live and test; Fly and Cloudflare by name
  prefix). An owner picks one when connecting, sees the rules and labels it gives, then edits them
  freely. A preset only writes rules and labels: the labels it creates start closed, granting
  nothing until an owner opens rights, except where the migration's optimistic choices open them.
- What a call says below the labelled resource qualifies an action inside the label's rights: a
  service label (`vercel[prod].deploy`, Stripe's mode), Gmail's correspondents. A built-in
  "account" label, closed by default, holds creation and lists spanning labels; on GitHub, one
  account is one repository, labels sort branches and repository-wide tools are in "account"
  . A second built-in label, "open", built in beside "account", is picked like any label, ticked by
  default and untickable, and held only beside another label of the account (amendment
  2026-12-14): it contains the catalog's tools marked as touching no data of the account (the
  service's documentation, its regions, "who am I"); anything that reveals account data, a
  calendar's free/busy included, is not in it, and "account" stays closed. A fresh account allows nothing until a label exists.
- A mission gets more only by asking a validator: one more label or account, yes or no; a
  temporary quota raise on its own counter (a claim); one action its label does not grant, for a
  single call with those arguments (the single-use approval, the label unchanged); a rule change.
  An action a label sets to ask first is answered the same way, call by call: approve this call
  or refuse. The answer "open the gate for the rest of the period" is gone, since a gate is the
  label's and a request never changes a label's rights; an owner sets the action to auto instead.
  Owners may narrow an account's validators to some of them; a share makes its holder an owner,
  all or nothing.
- **A resource is created where the rules place it.** Before a creating call, the gateway runs
  the requested name through the rules. If it lands in a label the mission holds, the creation
  goes through and the resource is born there, with that label's rights. If it lands in a label
  the mission does not hold, or in "no label", no validator is involved: the gateway warns that
  once created the resource is out of the mission's reach, and the agent confirms by resending the
  same call with an explicit confirmation flag. The resource then lives where the rules put it: to
  keep working on it, the agent asks for that label or proposes a rule change that includes the
  name, which the same warning reminds it of and which stays optional. In every case the creating
  action itself stays subject to the rights and quota of the label it falls under ("account" for a
  creation that names no resource); the confirmation only acknowledges the loss of reach, it
  grants nothing. There is no sandbox or welcome label. A resource whose name the service picks
  is placed by the rules once created, like a discovered one.
- The migration is optimistic: each label gets the most permissive gate and the highest quota the
  missions holding it had, existing rules take `auto`, GitHub's repository-wide tools are opened in
  "account"; a report then lists everything left open for the owners to tighten.

## Rejected alternatives

### A trust level, gate and quota per mission (the model in force)

It prices the agent, not the resource: two missions on one branch disagree, and every new mission
asks the owners to judge the same risks again.

### Overlapping labels, the strictest policy winning

It keeps today's "strictest candidate" reading and lets a badly written pattern pull a resource
under a looser label without anyone seeing it.

### Refuse overlapping patterns

Disjoint by refusal makes owners rewrite patterns until no two meet, and a resource created later
can still meet two; an order decides every case, as owners already know from firewalls.

### "No label" with read rights

Convenient, but a rule that misses a resource would still grant it something.

### "Never in the same mission" rules, and the mission creator answering requests

With disjoint labels each carrying its rights, keeping two labels apart adds a second place to read
a risk; and the person who judged a resource, not whoever wrote the mission, says yes to more.

## Amendment 2026-12-14 (accepted): "open" is picked, ticked by default

"Open" was held by every mission holding a label of the account. That was harmless while it
held nothing; now it carries rights (SDK 4.0, the tools a plugin marks as touching no account
data), and once an owner opens it every such mission would gain them with no one choosing.
So "open" is picked like any label: the form ticks it by default and the creator may untick it;
unticking or ticking it again is a mission edit, judged, versioned and audited. What is stored
is the untick (`mission_open_left_out`), not the pick, and one reader (`mission_held_labels`)
says what a mission holds: its picks, plus "open" on an account where it picks another label
and has not left "open" out. A mission issued or migrated before holds "open" exactly where it
holds a label of the account, so nothing changes for it, and the frozen migrate-labels command,
which rewrites the picks but not the untick, keeps an owner's untick on a re-run. A mission
that drops every other label of an account holds no "open" there.

Rejected: writing "open" as a pick in `mission_labels`. It needs a backfill of every mission
and a change to the frozen migrate-labels command, which deletes and rewrites the picks.
