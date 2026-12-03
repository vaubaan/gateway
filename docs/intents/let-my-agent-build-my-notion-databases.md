---
title: Let my agent build my Notion databases
status: implemented
actors: [consultant, developer]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-03
---

# Let my agent build my Notion databases

As someone whose agent works in Notion, I want it to create the databases it fills, shape their
properties and lay out their views under the pages I shared, so that a tracker of projects,
milestones and intents is set up without me building each table by hand.

## Create a database under a shared page

status: implemented
requires: mission, resource
creates: event
delivers: my-agent-works-alone-on-real-things
anchors: plugins/notion/src/databases.ts, plugins/notion/src/schema.ts, plugins/notion/src/classify.ts, plugins/notion/tests/unit/databases.test.ts
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog

## Change a database's properties under a permission of its own

status: implemented
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
anchors: plugins/notion/src/databases.ts, plugins/notion/src/schema.ts, plugins/notion/src/risk-catalog.yaml, plugins/notion/tests/unit/databases.test.ts, plugins/notion/tests/unit/plugin.test.ts
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog

## Add a view to a database

status: implemented
requires: mission, resource
creates: event
anchors: plugins/notion/src/databases.ts, plugins/notion/src/tools.ts, plugins/notion/tests/unit/databases.test.ts
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog
