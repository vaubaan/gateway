---
title: Hold one simple model of who may do what
status: proposed
actors: [team-lead, developer, teammate]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-16
---

# Hold one simple model of who may do what

As a person who connects accounts and builds missions with others, I want twelve words, one kind of
user and one way to ask, so that I can tell who may do what without learning roles, exceptions
and old names. The target is [the ideal model](../decisions/the-ideal-model-is-the-reference-target.md).

## Share my accounts as equals

### Manage an account as any of its users

status: proposed
requires: user, account
relieves: stuck-when-the-creator-is-away
acceptance:

- Every user of an account reconnects it, deletes it, adds and removes its users, and edits its rules, labels and rights; no screen names an owner, a creator or a validator
- The last user of an account cannot leave it or be removed; the screen says to add someone first

### Reach a mission through its accounts

status: proposed
requires: user, account, mission
relieves: stuck-when-the-creator-is-away
acceptance:

- A user who is a user of every account a mission's labels come from sees and manages it, whoever made it; nobody is invited to a mission and no mission has members
- A list shows the missions I cannot reach, each with the accounts I am not a user of

### Choose which accounts ring my bell

status: proposed
requires: user, account, request, notification
relieves: interrupted-all-the-time-or-not-when-it-mattered
acceptance:

- A request rings every user of its account whose bell for that account is on; a bell is turned off and on with one click on the account
- An account always keeps one bell on: the last user with a bell on must turn someone else's on before turning theirs off

### Name a token and keep it with its mission

status: proposed
requires: mission, mission-token
acceptance:

- A token is a name and a mission, with an optional expiry; there is no member token and no named token apart
- A token keeps working when the user who made it loses access; any user who reaches the mission revokes it

### Give access to people, never to a group

status: proposed
requires: user, group, account
acceptance:

- Only people are users of an account; no account, share or access check names a group
- An account a group holds today is given to the group's members before groups are retired

## Ask for more one way

### Ask for more with one request

status: proposed
requires: request, mission, label
relieves: an-agent-that-keeps-hitting-walls
acceptance:

- A refused call raises at most one request, whose sort follows from the failed condition: sort this resource, add this label, grant this action, reset the counter, approve this call
- The agent asks with one tool; claim, permission request, placement, account request and rule proposal are retired
- Any user of the account answers; one answer settles the request

### Keep a mission until it is revoked

status: proposed
requires: mission, mission-token
acceptance:

- A mission has no expiry; a token may have one
- No request extends a mission

## Sort and allow with one kind of label

### Find what no rule sorts in Unsorted

status: proposed
requires: resource, label, rule, unlabelled-item
relieves: a-permission-that-silently-needs-a-label
acceptance:

- Every resource type has a built-in label, Unsorted, with no rights; "no label" is written nowhere
- A new resource no rule matches lands in Unsorted, and a call on it raises the request "sort this resource"

### Give a label rights as a limit and an ask

status: proposed
requires: label, rights, quota, rate-limit, gate, trust-level
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- A right is an action with a limit per period and ask, yes or no; quota and rate limit are one limit, gate is ask
- Careful, Trusting and Autonomous are templates that write rights and are never stored; trust-raise proposals are retired
- A plugin's default limits come from its classic use cases run on its demo data: its documentation gives the calls per run, a busy day's volume, the limit and why that headroom

### Test a service's marks with rule fields

status: proposed
requires: rule, rule-field, service-label, qualifying-label
acceptance:

- A service label (a hosting platform's production) and a qualifying label (Gmail's correspondents) become rule fields; "label" means only a set of resources sorted by rules
- Each label stays a partition of one resource type

### Keep each label to one resource type

status: proposed
requires: label, rule, resource, level
acceptance:

- A label holds resources of one resource type only, and no grant spans two types
- On an account with two resource types (Brevo's domains and lists, Resend's domains and segments, a GitHub organisation's secrets and variables, Outlook's mailboxes and calendars), a label is saved only with its resource type: the editor asks for it, and the server refuses a label without one
- A rule catches only resources of its label's type: `name` = `*` into the label "domains" puts every domain there and no list, on the page, in its preview and at a call; a secret made since discovery is placed the same way
- At the first start of the release, a label saved before without a type gets the type of the resources its rules catch; one catching both types is split in two, one per type, with the same rights and picked by the same missions, so no mission loses or gains a call

### Test a field of a resource's parent in a rule

status: proposed
requires: rule, resource, level
acceptance:

- A rule may test a field of the resource's parent ("repository is shop and name is main")

### Start from a plugin's default rules

status: proposed
requires: rule, label, preset
acceptance:

- A plugin ships default rules and labels written at connection, edited like any other; no preset is offered or picked

## Read the model's twelve words everywhere

### Read the twelve words in every screen and doc

status: proposed
requires: user, account, label, mission, request
acceptance:

- Screens, the spec, the SDK and the user docs say resource type, part, action, ask, limit, Unsorted and user where they said level, slice, risk or macro-action, gate, quota, "no label" and owner or validator
- An old word appears only where a page says what it became
