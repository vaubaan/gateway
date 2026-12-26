---
title: Scope a mission with my own labels
status: implemented
actors: [developer, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-25
---

# Scope a mission with my own labels

As a person who connects accounts and writes missions, I want to read each service in its own
words, label what it holds the way I work, and say what never goes in the same mission, so that a
mission gets exactly what I meant and nothing I did not see.

## Read an account in the service's own words

status: implemented
requires: account, service, plugin
relieves: an-agent-that-keeps-hitting-walls
anchors: apps/gateway/src/app/(app)/accounts/[id]/account-items.tsx, apps/gateway/src/app/(app)/missions/cards/account-picker.tsx, apps/gateway/src/app/(app)/missions/cards/card-model.ts, apps/gateway/src/app/(app)/activity/record/cells.tsx, apps/gateway/src/lib/vocabulary/labels.ts, plugins/notion/src/resource-types.ts, apps/gateway/src/app/(app)/missions/cards/card-model.test.ts, apps/gateway/tests/e2e/labels-and-rules.spec.ts

## Read an account's resources by resource type

status: implemented
requires: account, plugin, resource, level
relieves: a-permission-that-silently-needs-a-label
anchors: apps/gateway/src/app/(app)/accounts/[id]/account-items.tsx, apps/gateway/src/app/(app)/accounts/[id]/labels/sorting-editor.tsx, apps/gateway/src/server/accounts/sorting-declared.ts, apps/gateway/src/server/accounts/sorting-service.ts, apps/gateway/tests/unit/app/account-items-by-type.test.tsx, apps/gateway/tests/integration/accounts/one-type-per-label.test.ts

## Label what an account holds

status: deprecated
requires: account, plugin
relieves: a-permission-that-silently-needs-a-label
anchors: apps/gateway/src/app/(app)/accounts/[id]/account-items.tsx, apps/gateway/src/app/(app)/accounts/[id]/account-view.tsx, apps/gateway/src/lib/labels/labels.ts, apps/gateway/src/lib/labels/labels.test.ts, apps/gateway/tests/e2e/labels-and-rules.spec.ts

## Keep apart what never goes in the same mission

status: deprecated
requires: account, plugin
relieves: a-mission-on-production-i-know-nothing-about
anchors: apps/gateway/src/app/(app)/accounts/[id]/account-view.tsx, apps/gateway/tests/integration/accounts/token-connect.test.ts, apps/gateway/tests/e2e/labels-and-rules.spec.ts

## Delete a label the missions hold

status: deprecated
requires: account, mission
anchors: apps/gateway/src/server/store/repositories/labels.ts, apps/gateway/src/app/(app)/missions/cards/card-model.ts, apps/gateway/tests/integration/accounts/label-delete.test.ts, apps/gateway/tests/e2e/labels-and-rules.spec.ts
acceptance:

- Deleting a label of mine that running missions hold is never refused for that: the delete first
  names each mission it changes, and which of them then reach nothing on the account; once I
  confirm, the label is taken out of those missions and deleted.
- A card that held the label and named items keeps reaching those items; a card that held only
  the label keeps its permissions and reaches nothing on the account, and reads "holds no branch:
  choose branches or a label" until its mission is edited.
- Each mission changed gets a new version, written as an edit by the person who deleted the
  label; the audit of the deletion names the missions it changed. The rules naming the label go
  with it, as before.
- A label the permissions of a running mission name (Gmail's correspondents) is still refused
  deletion until those missions change: taking it out would rewrite their permissions.

## Leave items out of a label by pattern

status: deprecated
requires: account, plugin
anchors: apps/gateway/src/lib/labels/labels.ts, apps/gateway/src/lib/labels/labels.test.ts, apps/gateway/tests/integration/execution/correspondent-labels.test.ts
acceptance:

- A label's pattern may leave names out with `!`: an item carries the label when its name matches
  one of the pattern's globs without `!` and none with it. `*, !main` gives the label to every
  branch but main; a pattern made only of `!` globs starts from every item, so `!main` reads the
  same as `*, !main`.
- The editor reads the result back before saving ("not-main = *, !main: today staging, fix/login,
  feature/billing"), and the account page, the mission picker and a mission's reach follow it.
- A branch created since the last discovery is reached by a held label's pattern only when its
  name is not left out; a branch the pattern leaves out stays unlabelled, so a mission holding the
  unlabelled items reaches it.
- At a level whose labels the plugin itself matches (Gmail's correspondents), a pattern with `!`
  is refused, saying it is not offered there yet.
- A rule "main never with not-main" then keeps main apart from every other branch, now and later.
- A rule whose two labels are both given to an item today says so before it is written ("main and
  sbw-sofiam-masterclass are both given to main"): a mission naming that item breaks it, and one
  holding either label reaches it anyway.

## Choose what a mission may touch, by label or by name

status: deprecated
requires: account, mission
delivers: each-mission-gets-less
anchors: apps/gateway/src/app/(app)/missions/cards/account-picker.tsx, apps/gateway/src/app/(app)/missions/cards/card-model.ts, apps/gateway/src/app/(app)/missions/cards/card-model.test.ts, apps/gateway/tests/e2e/issue-mission.spec.ts, apps/gateway/tests/e2e/labels-and-rules.spec.ts

## Label and grant each service at its own level

status: implemented
requires: account, plugin, mission
relieves: a-permission-that-silently-needs-a-label
anchors: plugins/github/src/resource-types.ts, plugins/vercel/src/resource-types.ts, plugins/supabase/src/resource-types.ts, plugins/gmail/src/resource-types.ts, packages/plugin-sdk/src/mission-card.ts, packages/plugin-sdk/src/item-refs.ts, packages/policy-engine/src/qualifier-labels.ts, apps/gateway/src/app/(app)/activity/record/cells.tsx, apps/gateway/src/server/execution/call-path.ts, apps/gateway/src/server/execution/call-path.test.ts, apps/gateway/src/server/execution/mission-context.ts, apps/gateway/tests/integration/execution/correspondent-labels.test.ts, apps/gateway/tests/integration/store/github-branches-migration.test.ts
acceptance:

- A GitHub account is one repository and a mission is granted by branch; its default rules, written when the account is connected, put `main`, `release/*` and protected branches in `protected`, and `feature-*`, `feat/*` and `fix/*` in `work`.
- Vercel's production, preview and development are resources of their own type, `environment`, under each project, and a Supabase preview branch is a project resource whose rule field `type` is `preview`; the Supabase reference says that a project can hold preview branches, not that it runs one project per environment.
- A plugin can add its own section to the mission card (the Git remote address) without restating the rights already picked.
- The account page opens on the account's top level in the service's word ("team acme", "repository acme-org/web"), never only the service's name.
- The Activity's "Where" shows the whole path of a call, level by level (repository › branch, team › project › environment), not only the item it named.
- A Gmail mission gets the whole mailbox, with no exclusion rule; its permissions are written with the user's correspondent labels ("Draft to internal and partners"), which replace Internal, Allow-list and External.

## Sort my correspondents into labels

status: implemented
requires: account, plugin
relieves: a-permission-that-silently-needs-a-label
anchors: apps/gateway/src/server/accounts/correspondents.ts, apps/gateway/src/server/accounts/correspondent-handlers.ts, apps/gateway/src/app/(app)/accounts/[id]/correspondents-section.tsx, apps/gateway/src/server/execution/mission-context.ts, apps/gateway/tests/integration/accounts/correspondents-route.test.ts, apps/gateway/tests/integration/execution/correspondent-labels.test.ts, apps/gateway/tests/e2e/labels-and-rules.spec.ts
acceptance:

- On a Gmail account page, a "Correspondents" section lists my labels of the correspondents, each with its patterns and the addresses I wrote by hand, and the running missions whose permissions name it; I add, edit and remove them there.
- A label is a name a permission can carry (lowercase letters, digits and dashes, never "unlabelled"), comma-separated patterns (`*@vendor.com, *@vendor.fr`) and addresses by hand; a pattern leaving addresses out with `!` is refused, saying it is not offered there yet.
- A correspondent label is never granted nor named by a rule: it is not in the account page, and a mission's permission lines name it (`gmail[partners].send-to`).
- A label a running mission's permissions name is neither renamed nor deleted while they do: the refusal names the missions; its patterns and addresses may change, and the next call reads them.

## Sort my correspondents into labels on an SDK 6 account

requires: account, plugin, mission
relieves: a-permission-that-silently-needs-a-label
anchors: apps/gateway/src/server/accounts/correspondents-sorted.ts, apps/gateway/src/server/accounts/correspondents.ts, apps/gateway/src/server/accounts/correspondent-handlers.ts, apps/gateway/src/app/(app)/accounts/[id]/correspondents-section.tsx, packages/plugin-sdk/src/correspondents.ts, apps/gateway/tests/integration/accounts/correspondents-sorted-route.test.ts

## Be told when a mail account has no recipient label yet

status: proposed
requires: account, plugin, label
relieves: a-permission-that-silently-needs-a-label
acceptance:

- A sending account (Brevo, Resend) whose rules sort no recipient into any label says so on its page, in its Correspondents section: no address or domain can be sent to until a recipient label is created there
- The same words appear where a mission is created when it picks such an account, beside its send actions, and in the refusal an agent receives for a send to a recipient no label holds, with the account page's address
- Creating a recipient label from the Correspondents section, which works today, removes the notice at once; nothing is created for the owner
- An account that already holds a recipient label shows no notice

## Reach every unlabelled item, now and later

status: deprecated
requires: account, mission, unlabelled-item
anchors: apps/gateway/migrations/0054_unlabelled_holdings.sql, apps/gateway/src/server/store/mission-reach.ts, apps/gateway/src/app/(app)/missions/cards/card-model.ts, apps/gateway/src/app/(app)/accounts/[id]/account-items.tsx, apps/gateway/src/server/accounts/unlabelled-at-start.ts, apps/gateway/src/server/store/repositories/missions/gone-items.ts, apps/gateway/tests/integration/accounts/unlabelled-at-start.test.ts, apps/gateway/tests/integration/git/git-remote.test.ts

## See which card holds an item the ticked choice brings in

status: deprecated
requires: account, mission
acceptance:

- In the picker of a card, an item another card of the mission already holds reads "in another card", even when the label or the unlabelled items ticked on this card bring it in; it never reads "included above".
- The unlabelled choice, or a label, that would take in an item another card holds says so before "Add card", instead of the save refusing the overlap.

## Never take a capped discovery for a complete one

status: proposed
requires: account, plugin
acceptance:

- A GitHub discovery that reaches its page cap (1,000 branches) fails, saying the repository has more branches than it reads, instead of returning the branches it read.
- After such a discovery no branch of the account goes stale, and the start's cleaning removes none.

## Be told why a service listed none of a resource type

status: implemented
requires: account, plugin, resource
relieves: a-permission-that-silently-needs-a-label
anchors: packages/plugin-sdk/src/discovered.ts, apps/gateway/src/server/accounts/discovery.ts, apps/gateway/src/server/accounts/account-reads.ts, apps/gateway/src/app/(app)/accounts/[id]/account-items.tsx, apps/gateway/src/app/(app)/accounts/[id]/labels/sorting-editor.tsx, plugins/meta-ads/src/execute.ts, packages/plugin-sdk/tests/unit/discovered.test.ts, apps/gateway/tests/integration/accounts/unread-discovery.test.ts, apps/gateway/tests/unit/app/account-items-owner-lists.test.tsx, plugins/meta-ads/tests/unit/campaigns.test.ts

## Read each label's resources and their settings in its card

status: proposed
requires: account, label, resource, plugin
relieves: a-permission-that-silently-needs-a-label
acceptance:

- Under "What an agent may do on each label", each label card shows, folded or not, the resources its rules put in it: id, name, and the settings the owner set on each (a Meta ad account's ceilings, "hidden from new missions"); a label with more than a few shows the first ones and "All N"
- Each resource's settings open from a link always visible on its line (no hover): its name, hidden from new missions, the plugin's lists, saved as today
- The account page has no separate list of its resources any more ("Ad accounts and pages and instagram accounts 4"); the resources in no label, and a list the service refused at the last refresh, are said in one short line under the labels table
- "Updated … · Refresh" moves to the head of the labels table
- An account whose labels cannot be shown (revoked, its plugin not served) keeps its list of resources as today


status: implemented
requires: mission, account
relieves: an-agent-that-keeps-hitting-walls
anchors: apps/gateway/src/server/execution/label-holdings.ts, apps/gateway/src/server/accounts/label-placement.ts, apps/gateway/src/server/execution/mission-context.ts, apps/gateway/src/server/execution/resource-stage.ts, apps/gateway/src/lib/labels/labels.ts, apps/gateway/src/lib/missions/preview.ts, apps/gateway/tests/integration/store/missions.test.ts, apps/gateway/tests/integration/execution/pipeline.test.ts

## Save an edit to a mission that already breaks a rule

status: deprecated
requires: mission, account, rule
anchors: apps/gateway/src/server/store/repositories/missions/edit.ts, apps/gateway/src/server/missions/store-refusals.ts, apps/gateway/src/server/missions/mission-edits.ts, apps/gateway/src/lib/missions/versions.ts, apps/gateway/src/app/(app)/missions/new/form-state.test.ts

## Keep my missions working through the change

status: implemented
requires: account, mission
anchors: apps/gateway/migrations/0048_labels_replace_environments.sql, apps/gateway/src/server/plugins/loader.test.ts, apps/gateway/src/server/plugins/loader.ts, apps/gateway/src/server/compose/outgrown-plugins.ts, apps/gateway/tests/integration/store/labels-migration.test.ts, apps/gateway/tests/integration/plugins/outgrown-before-labels.test.ts, CHANGELOG.md

## Keep my Gmail permissions through the change

status: implemented
requires: account, mission
anchors: apps/gateway/migrations/0051_gmail_correspondent_labels.sql, apps/gateway/migrations/0052_gmail_refusals_on_labels.sql, apps/gateway/tests/integration/store/gmail-correspondents-migration.test.ts, apps/gateway/tests/integration/store/gmail-refusals-migration.test.ts, CHANGELOG.md
acceptance:

- With the correspondent labels of Gmail, a Gmail account's Internal becomes a label matching the mailbox's domain by pattern, its Allow-list a label given by hand to its current addresses, and External the correspondents with no label.
- Each Gmail mission's permissions are written on those labels, with the trust level each had; the CHANGELOG of that release lists it.
