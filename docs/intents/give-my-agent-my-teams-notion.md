---
title: Give my agent my team's Notion
status: proposed
actors: [team-lead, developer]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-03
---

# Give my agent my team's Notion

As a person who works in a Notion workspace, I want to connect it by signing in as myself and give
a mission whole teamspaces or my private pages, so that my agent works where my team keeps its
pages without a Workspace Owner creating a connection and sharing pages with it one by one.

## Connect Notion by signing in as myself

status: implemented
creates: account, resource
anchors: plugins/notion/src/credential.ts, plugins/notion/src/discovery.ts, apps/gateway/src/server/accounts/mapping.ts, apps/gateway/src/app/(app)/accounts/[id]/not-served.tsx, plugins/notion/tests/unit/discovery.test.ts
spec: ../spec/vaubaan-gateway-02-domain.md#22-definitions

## Choose a mission's Notion pages by teamspace or Private

status: implemented
requires: mission, account, resource
delivers: each-mission-gets-less
anchors: plugins/notion/src/discovery.ts, plugins/notion/src/place.ts, plugins/notion/tests/unit/discovery.test.ts, plugins/notion/tests/unit/place.test.ts
spec: ../spec/vaubaan-gateway-02-domain.md#22-definitions

## Let my agent work in Notion only in the mission's teamspaces

status: implemented
requires: mission, resource
creates: event
anchors: plugins/notion/src/place.ts, plugins/notion/src/execute.ts, plugins/notion/src/identity.ts, plugins/notion/tests/unit/place.test.ts, plugins/notion/tests/unit/execute.test.ts
spec: ../spec/gateway-risk-model.md

## Let my agent build databases and their views in the mission's teamspaces

Creating a database (`notion.database-create`) sits in Write, and changing its columns (`notion.database-update`) in Reorganize.

### Create a database and change its columns

status: implemented
requires: mission, resource
creates: event
anchors: plugins/notion/src/call.ts, plugins/notion/src/tools.ts, plugins/notion/src/risk-catalog.yaml, plugins/notion/tests/unit/classify.test.ts, plugins/notion/tests/unit/risk-catalog.test.ts
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog

### Add a view to a database

status: proposed
requires: mission, resource
creates: event
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog
acceptance:

- `notion__create_view` is listed, and adding a view (table, board, list, calendar, timeline, gallery) to a database the mission's space holds is placed like any database call; a database in another teamspace is refused and changes nothing.
- Adding a view touches its own permission, which does not wait for a yes at Careful.
- Today `notion-create-view` and `notion-update-view` are left out in `plugins/notion/src/identity.ts` "to keep the plugin small"; Fiabilis FWD asked for views on 2026-12-03.
