---
title: Scope a mission with my own labels
status: proposed
actors: [developer, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-08
---

# Scope a mission with my own labels

As a person who connects accounts and writes missions, I want to read each service in its own
words, label what it holds the way I work, and say what never goes in the same mission, so that a
mission gets exactly what I meant and nothing I did not see.

## Read an account in the service's own words

status: proposed
requires: account, service, plugin
relieves: an-agent-that-keeps-hitting-walls
acceptance:

- The account page, the picker, the mission card and the activity are drawn from the paths the plugin already produces, each level named with the service's own word (repository, branch, project, zone, mailbox); "plane", "resource", the environment fields and the default environment appear nowhere.
- A picker's title names the level it grants in the service's word ("Which branches may the agent touch?"), never a generic noun.
- A step of the connect flow carries no "1 of 3" counter in a pill.
- Notion's level reads "teamspaces and private spaces" in the plural, never "private space".

## Label what an account holds

status: proposed
requires: account, plugin
relieves: a-permission-that-silently-needs-a-label
acceptance:

- Only the service labels a plugin declares are shown as coming from the service; nowhere else is a label shown that the user did not create.
- The user's labels always add to the service's, on every plugin, at the level the plugin declares.
- A label is given to every item matching a pattern, or by hand to the items ticked in the "+ New label" editor or in the Label cell of a row on the account page; the editor reads the result back ("customer = web, by hand") before saving.
- The account page shows a Label column and one short line that reads the patterns and rules back, ending with "Change the rules".

## Keep apart what never goes in the same mission

status: proposed
requires: account, plugin
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- Connecting an account is two steps: the labels first, then the "Never in the same mission" rules built on them; nothing is set or ticked in advance.
- The rule editor offers only what the plugin declares a rule may name, and reads the rule back in plain words with what it touches today.
- A new rule that existing missions break lists those missions and asks what to do; no mission is changed silently.

## Choose what a mission may touch, by label or by name

status: proposed
requires: account, mission
delivers: each-mission-gets-less
acceptance:

- The picker offers a label ("Every preview, now and later") or items one by one; an item a rule excludes is greyed with the rule in plain words ("you cannot mix preview and production"), and a line under the picker names the account's rules.
- A mission sets a trust level per label of the account, service and user labels alike: "runs freely on staging, ask me first on production" holds for Supabase projects labelled by the user.
- The mission card reads what was ticked, "now and later", then today's matches ("every preview, now and later · today web, api").
- A plugin can add its own section to the mission card (the Git remote address) without restating the rights already picked.

## Label and grant each service at its own level

status: proposed
requires: account, plugin, mission
relieves: a-permission-that-silently-needs-a-label
acceptance:

- A GitHub account is one repository and a mission is granted by branch; GitHub's branch protection is offered as a suggested label the user adds or ignores.
- Vercel's production, preview and development, and Supabase's preview on a preview branch, are service labels; the Supabase reference says that a project can hold preview branches, not that it runs one project per environment.
- The Vercel plugin suggests "preview never with production" as a rule the user adds or ignores; nothing is added without them.
- A Gmail mission gets the whole mailbox, with no exclusion rule; its permissions are written with the user's correspondent labels ("Draft to internal and partners"), which replace Internal, Allow-list and External.

## Have the gateway hold the rules

status: implemented
requires: mission, account
relieves: an-agent-that-keeps-hitting-walls
anchors: apps/gateway/src/server/store/repositories/missions/validation.ts, apps/gateway/src/server/store/mission-reach.ts, apps/gateway/src/server/execution/mission-context.ts, apps/gateway/src/server/execution/resource-stage.ts, apps/gateway/src/lib/labels/labels.ts, apps/gateway/src/lib/missions/preview.ts, apps/gateway/src/lib/missions/holding-split.ts, apps/gateway/src/server/accounts/account-labels.ts, apps/gateway/tests/integration/store/missions.test.ts, apps/gateway/tests/integration/execution/pipeline.test.ts

## Keep my missions working through the change

status: implemented
requires: account, mission
anchors: apps/gateway/migrations/0048_labels_replace_environments.sql, packages/plugin-sdk/src/paths-issues.ts, apps/gateway/src/server/plugins/loader.ts, apps/gateway/src/server/compose/outgrown-plugins.ts, apps/gateway/tests/integration/store/labels-migration.test.ts, apps/gateway/tests/integration/plugins/outgrown-before-labels.test.ts, CHANGELOG.md

## Keep my Gmail permissions through the change

status: proposed
requires: account, mission
acceptance:

- With the correspondent labels of Gmail, a Gmail account's Internal becomes a label matching the mailbox's domain by pattern, its Allow-list a label given by hand to its current addresses, and External the correspondents with no label.
- Each Gmail mission's permissions are written on those labels, with the trust level each had; the CHANGELOG of that release lists it.
