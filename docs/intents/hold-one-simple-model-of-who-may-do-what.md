---
title: Hold one simple model of who may do what
status: proposed
actors: [team-lead, developer, teammate]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-18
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

### Give a user to an account left without one

status: proposed
requires: administrator, user, account, notification
acceptance:

- Deactivating a user is never blocked by the accounts they are the last user of: their departure does not wait for anyone
- An account left with no user, by a deactivation or by the move from owners and groups to users, takes no call and lists on the administrator's page with the reason and the date, until an administrator gives it a user
- When the only user whose bell was on for an account leaves, the bell turns on for every user who remains

### Reach a mission through its accounts

status: implemented
requires: user, account, mission
anchors: apps/gateway/src/server/store/reach.ts, apps/gateway/src/server/missions/mission-reads.ts, apps/gateway/src/server/missions/mission-lookups.ts, apps/gateway/src/app/(app)/missions/page.tsx, apps/gateway/migrations/0071_mission_reach_and_named_tokens.sql, apps/gateway/tests/integration/authority/users-and-reach.test.ts, apps/gateway/tests/integration/missions/missions-i-cannot-reach.test.ts, apps/gateway/tests/unit/structural/authority-not-snapshotted.test.ts, apps/gateway/tests/e2e/team-mission.spec.ts
relieves: stuck-when-the-creator-is-away
acceptance:

- A user who is a user of every account a mission's labels come from sees and manages it, whoever made it; nobody is invited to a mission and no mission has members
- A list shows the missions I cannot reach, each with the accounts I am not a user of
- At the upgrade, a member who no longer reaches a mission loses it in the interface, and their key becomes a named token of the mission that keeps working; the active tokens of a mission no one can reach any more are revoked, and the mission stays

### Choose which accounts ring my bell

status: implemented
requires: user, account, request, notification
anchors: apps/gateway/migrations/0072_account_bells.sql, apps/gateway/src/server/authority/bells.ts, apps/gateway/src/server/accounts/bell-handlers.ts, apps/gateway/src/app/(app)/accounts/[id]/bells-section.tsx, apps/gateway/src/server/notifications/dispatch.ts, apps/gateway/tests/integration/authority/bells.test.ts, apps/gateway/tests/integration/accounts/bells-route.test.ts, apps/gateway/tests/integration/store/account-bells-migration.test.ts
relieves: interrupted-all-the-time-or-not-when-it-mattered
acceptance:

- A request rings every user of its account whose bell for that account is on; a bell is turned off and on with one click on the account
- Every user of the account answers its requests, rung or not; the first yes or no settles a request, and the audit names who answered
- An account always keeps one bell on: the last user with a bell on must turn someone else's on before turning theirs off
- When the only user with a bell on leaves, is removed or is deactivated, the bell turns on for every user who remains
- At the upgrade, the bell is on for every user notified today: each person named to answer the account's requests, or every user when none was named

### Name a token and keep it with its mission

status: implemented
requires: mission, mission-token
creates: mission-token
anchors: apps/gateway/src/server/missions/token-service.ts, apps/gateway/src/server/missions/mission-tokens.ts, apps/gateway/src/server/missions/named-token.ts, apps/gateway/src/app/(app)/missions/[id]/team-section.tsx, apps/gateway/migrations/0071_mission_reach_and_named_tokens.sql, apps/gateway/tests/integration/missions/tokens.test.ts, apps/gateway/tests/integration/execution/team-door.test.ts
relieves: asking-someone-for-a-token
delivers: my-key-in-one-click, every-call-under-my-own-name, nothing-to-configure
acceptance:

- A token is a name and a mission, with an optional expiry; there is no member token and no named token apart
- A token keeps working when the user who made it loses access; any user who reaches the mission revokes it

### Give access to people, never to a group

status: implemented
requires: user, group, account
anchors: apps/gateway/migrations/0070_account_users.sql, apps/gateway/src/server/authority/authority-service.ts, apps/gateway/src/server/store/repositories/account-users.ts, apps/gateway/tests/integration/authority/handlers.test.ts
acceptance:

- Only people are users of an account; no account, share or access check names a group
- An account a group holds today is given to the group's members before groups are retired

## Ask for more one way

### Ask for more with one request

status: implemented
requires: request, mission, label
anchors: apps/gateway/src/server/store/repositories/request-raise.ts, apps/gateway/src/server/execution/request-tool.ts, apps/gateway/src/server/execution/reach-ask.ts, apps/gateway/src/server/execution/grant-ask.ts, apps/gateway/src/server/requests/sorting-decision.ts, apps/gateway/migrations/0077_one_request.sql, apps/gateway/tests/integration/requests/four-refusals.test.ts, apps/gateway/tests/integration/requests/grant-action.test.ts, apps/gateway/tests/integration/requests/reach-resource-unsorted.test.ts, apps/gateway/tests/integration/requests/reach-resource.test.ts, apps/gateway/src/server/execution/request-tool.test.ts
relieves: an-agent-that-keeps-hitting-walls
acceptance:

- A refused call raises at most one request, whose sort follows from the failed condition: reach this resource, add this label (the root, on a call naming no resource), grant this action, reset the counter, approve this call
- The gateway raises the request with the refusal, which carries its URL and id; an open request of the same mission, sort and subject is reused, and the agent never chooses the sort
- The agent follows its request with one tool, `vaubaan__request`: it reads the state, adds its reason, or waits for the answer; claim, permission request, placement, account request and rule proposal are retired
- Any user of the account answers; one answer settles the request, and the users of the account whose bell is lit are rung
- Reach this resource, found in Unsorted, writes a rule that places the resource in a label of its type, the user picking which; grant this action gives the label the right, with its limit, period and ask, for every mission that holds it, and shows those missions first
- At most ten new requests of the sorts reach this resource, add this label and grant this action per mission per rolling 24 hours; a refusal past that raises none and says so
- An answer never runs the call: the agent sends it again

### Ask for access when a call reaches several labels

status: implemented
requires: request, mission, label
relieves: an-agent-that-keeps-hitting-walls
anchors: apps/gateway/src/server/execution/grant-ask.ts, packages/gateway-core/src/parts-gateway.ts, apps/gateway/src/server/store/repositories/request-raise.ts, apps/gateway/src/server/requests/sorting-decision.ts, apps/gateway/src/server/accounts/sorting-requests.ts, apps/gateway/src/server/requests/request-reads.ts, apps/gateway/src/app/(app)/waiting/sorting-views.tsx, apps/gateway/tests/integration/execution/main-under-default-rules.test.ts, apps/gateway/tests/integration/requests/grant-action.test.ts, apps/gateway/tests/unit/app/grant-request-page.test.tsx
spec: ../spec/vaubaan-gateway-03-authority.md#33-bis-asking-for-more-one-request
acceptance:

- A call refused `action-not-granted` whose parts reach several labels raises one request to grant each missing action to the label its part landed in
- Example: `github__merge_pull_request` from `feat/x` into `main` under the default rules reaches `work` (read the head) and `protected` (write `main`); the refusal names `github.branch-write` in `protected` and carries a request URL
- Example: `github__create_release` reaches the root (`github.create-release`) and `main` (`github.read-code` of the tagged commit); its refusal carries a request URL, as in 5.x
- The request still never runs the call, and a user still answers it for the label alone

### Ask for a resource my agent's mission does not reach without telling it whether the resource exists

status: implemented
requires: mission-token
creates: permission-request
relieves: an-agent-that-keeps-hitting-walls
anchors: apps/gateway/src/server/execution/reach-ask.ts, apps/gateway/src/server/execution/resource-stage.ts, apps/gateway/src/server/requests/reach-decision.ts, apps/gateway/src/server/requests/answerers.ts, apps/gateway/src/server/requests/request-reads.ts, apps/gateway/src/app/(app)/waiting/reach-view.tsx, apps/gateway/src/server/notifications/dispatch.ts, apps/gateway/migrations/0082_reach_resource.sql, apps/gateway/tests/integration/requests/reach-resource-github.test.ts, apps/gateway/tests/integration/requests/reach-resource.test.ts, apps/gateway/tests/integration/requests/reach-resource-unsorted.test.ts, apps/gateway/tests/integration/requests/four-refusals.test.ts, apps/gateway/tests/e2e/reach-request.spec.ts
spec: ../spec/vaubaan-gateway-03-authority.md#33-bis-asking-for-more-one-request

### Keep a plugin's ceiling outside the five refusals

status: implemented
requires: plugin, rate-limit, mission, request, audit
anchors: apps/gateway/src/server/execution/ceiling.ts, apps/gateway/src/server/execution/index.ts, packages/gateway-core/src/errors.ts, apps/gateway/migrations/0079_refusal_codes_five.sql, apps/gateway/src/server/migration-dry-run/report-0079.ts, apps/gateway/src/server/execution/ceiling.test.ts, apps/gateway/tests/integration/execution/plugin-ceiling.test.ts
acceptance:

- A call cut by the ceiling the plugin declares to protect the service's API is answered `rate-limited`, with `retry_after_seconds` in the tool result's body and no HTTP `Retry-After` header
- It opens no request and does not count against any label's limit; no user sets or raises the ceiling
- The call leaves its audit record, as every refused call does

### Keep a mission until it is revoked

status: implemented
requires: mission, mission-token
anchors: apps/gateway/migrations/0075_missions_until_revoked.sql, apps/gateway/src/server/migration-dry-run/report-0075.ts, packages/gateway-core/src/pipeline.ts, packages/gateway-core/src/errors.ts, apps/gateway/src/server/store/repositories/missions/lifecycle.ts, apps/gateway/src/lib/missions/summary.ts, apps/gateway/src/server/requests/claim.ts, apps/gateway/tests/integration/store/missions-until-revoked-migration.test.ts, apps/gateway/tests/integration/store/keys-before-after.test.ts
acceptance:

- A mission has no expiry; a token may have one
- No request extends a mission
- A mission expired before the release is revoked by the migration, never made active again
- A refused call of a revoked mission is answered `mission-revoked`

## Sort and allow with one kind of label

### Find what no rule sorts in Unsorted

status: proposed
requires: resource, label, rule, unlabelled-item
relieves: a-permission-that-silently-needs-a-label
acceptance:

- Every resource type has a built-in label, Unsorted, with no rights; "no label" is written nowhere
- A new resource no rule matches lands in Unsorted, and a call on it raises the request "sort this resource"
- Unsorted is never offered to a mission: a call on a resource in it is refused, whatever the mission holds
- The sorting page counts what Unsorted holds, type by type on an account with two
- Every label stores its resource type: the release that brings Unsorted refuses to start while a label has none

### Give a label rights as a limit and an ask

status: proposed
requires: label, rights, quota, rate-limit, gate, trust-level
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- A right is an action with a limit per period and ask, yes or no; quota and rate limit are one limit, gate is ask
- Careful, Trusting and Autonomous are templates that write rights and are never stored; trust-raise proposals are retired
- A plugin's default limits come from its classic use cases run on its demo data: its documentation gives the calls per run, a busy day's volume, the limit and why that headroom
- The plugin's rate ceiling, declared per action to protect the service's API, is no part of a right and no user sets it; a call over it is answered `rate-limited` and counts nothing
- Each call is decided on the plugin's parts, each a resource and an action of its type: the part's label, then its right, limit and ask; a call the plugin splits into no part is refused `call-declined`, never sent to a catch-all action, which no plugin has

### Test a service's marks with rule fields

status: proposed
requires: rule, rule-field, service-label, qualifying-label
acceptance:

- A service label (a hosting platform's production) and a qualifying label (Gmail's correspondents) become rule fields; "label" means only a set of resources sorted by rules
- Each label stays a partition of one resource type
- A rule may test a field of the parent type beside the resource's own: `repository` is `shop` AND `name` is `main` catches shop's main only, on the page and at the call
- A plugin declares its rule fields on each resource type; a field the plugin could not read for a resource matches no condition, negated or not
- A mail is allowed per correspondent its call names, sorted by my rules on the address and its domain; mail whose sender the call cannot name (a thread fetched, a search not bounded by its senders) is the mailbox's "read mail whoever sent it"; a no-reply address is trusted only through a rule I write, and the plugin's default rules trust nobody

### Keep each label to one resource type

status: implemented
requires: label, rule, resource, level
anchors: apps/gateway/src/lib/labels/sorting.ts, apps/gateway/src/server/accounts/sorting-declared.ts, apps/gateway/src/server/accounts/sorting-service.ts, apps/gateway/src/server/accounts/sorting-handlers.ts, apps/gateway/src/server/accounts/label-placement.ts, apps/gateway/src/server/execution/label-holdings.ts, apps/gateway/src/app/(app)/accounts/[id]/labels/sorting-model.ts, packages/plugin-sdk/src/rule-declaration.ts, apps/gateway/tests/integration/accounts/one-type-per-label.test.ts, apps/gateway/src/lib/labels/sorting.test.ts
spec: ../spec/gateway-risk-model.md

### Read the account itself in the root label, never in Unsorted

status: implemented
requires: label, resource, rule
relieves: a-mission-on-production-i-know-nothing-about
anchors: apps/gateway/src/server/accounts/sorting-service.ts, apps/gateway/src/server/accounts/label-placement.ts, apps/gateway/src/server/accounts/level-scope.ts, apps/gateway/src/lib/labels/sorting-preview.ts, apps/gateway/src/app/(app)/accounts/[id]/account-items.tsx, apps/gateway/src/app/(app)/accounts/[id]/labels/sorting-model.ts, apps/gateway/tests/integration/accounts/root-in-root-label.test.ts, apps/gateway/tests/unit/app/account-items-by-type.test.tsx
spec: ../spec/gateway-risk-model.md
acceptance:

- On an SDK 6 account, the resource of the root type (the account itself: a GitHub repository, a Vercel team) shows in the built-in root label, whatever the rules say: on the account page, in the sorting preview, in the labels a new mission may pick, on the mission page and in the kit
- No rule places it: a rule that would match it (such as `name *`) does not take it into a label of another type
- It is never counted in Unsorted, and the page offers no "Put in…" for it; an exact rule on its name places nothing
- The engine's decision is unchanged: a part on the root type is judged by the root label

### Give a label only the actions of its type

status: implemented
requires: label, rights, mission
relieves: a-mission-on-production-i-know-nothing-about
anchors: apps/gateway/src/server/store/repositories/account-sorting.ts, apps/gateway/src/server/accounts/sorting-service.ts, apps/gateway/src/server/compose/registry.ts, apps/gateway/src/server/store/catalog-index.ts, apps/gateway/tests/integration/accounts/rights-of-its-type.test.ts
spec: ../spec/gateway-risk-model.md
acceptance:

- On an SDK 6 account, a right on an action of another type than the label's is refused at save, with a message naming the action, its type and the label; nothing is written
- What a label's rights show is what a mission picking it carries: the same rights, line for line
- Opening a label at a trust level gives it only its own level's actions, on a 5.x account as on an SDK 6 one
- On a 5.x account, a right stored outside its label's level never lets a call pass that the level refuses: proved on every sample call of each 5.x plugin sorted below root, kept as a guard until 5.x goes

### Test a field of a resource's parent in a rule

status: proposed
requires: rule, resource, level
acceptance:

- A rule may test a field of the resource's parent ("repository is shop and name is main")

### Start from a plugin's default rules

status: implemented
requires: rule, label, preset
anchors: apps/gateway/src/server/accounts/default-rules.ts, apps/gateway/src/server/accounts/connect.ts, packages/plugin-sdk/src/resource-types.ts, apps/gateway/src/server/accounts/default-rules.test.ts, apps/gateway/tests/integration/accounts/token-connect.test.ts
acceptance:

- A plugin ships default rules and labels written at connection, edited like any other; no preset is offered or picked
- The default labels start with no rights; nothing links the account to the plugin's default rules afterwards, so a new version of the plugin rewrites nothing on an account already connected
- A default rule that names a field its type does not declare stops the plugin at build and at load, and so does a negated account value (`from`) in an OR rule, which cannot be written as one rule
- A default rule reading the account's own value (`from`) is written with that value, read from the first discovery; with no such value it is not written, and what it would catch stays in Unsorted

### Keep protected branches behind their own action

status: implemented
requires: label, resource, rule, action
spec: ../spec/gateway-risk-model.md#74-github--one-repository-per-account-labels-of-branches
anchors: plugins/github/src/parts.ts, plugins/github/src/actions.yaml, plugins/github/src/git-remote.ts, packages/policy-engine/src/trust-level.ts, packages/plugin-sdk/src/actions.ts, apps/gateway/migrations/0085_protected_branch_write.sql, apps/gateway/src/server/migration-dry-run/report-0085.ts, plugins/github/tests/unit/git-push-parts.test.ts, plugins/github/tests/unit/split.test.ts, apps/gateway/tests/integration/store/protected-branch-write-migration.test.ts
acceptance:

- A merge or a write into a protected branch is an action of its own, `github.protected-branch-write`, which `github.branch-write` does not grant; migration 0085 gives it, with the same ask and limit, to every label holding `github.branch-write` that may hold a protected branch (a protected name, a branch GitHub protects or the default branch, or no rule ruling them out, as migration 0083 read it), and to no other label, so no access widens and those labels keep working
- A branch counts as protected when it is the repository's default branch, when GitHub's protection rules or rulesets hold it (discovery's `GET /repos/{owner}/{repo}/branches?protected=true`, which covers both), or when the account does not list it; a read of the protection that fails fails the discovery, so no branch turns unprotected for it
- A push that creates a branch starts its discovery, so the branch lands in its label from the fact GitHub gives; until then it counts as protected, whatever its name, the first push of an empty repository included; a branch GitHub already holds but the account does not list yet is never taken for a new one
- Every template writes `github.protected-branch-write` asked, at the Careful limit

## Read the model's twelve words everywhere

### Read the twelve words in every screen and doc

status: proposed
requires: user, account, label, mission, request
acceptance:

- Screens, the spec, the SDK and the user docs say resource type, part, action, ask, limit, Unsorted and user where they said level, slice, risk or macro-action, gate, quota, "no label" and owner or validator
- An old word appears only where a page says what it became
