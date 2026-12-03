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

status: proposed
creates: account, resource
spec: ../spec/vaubaan-gateway-02-domain.md#22-definitions
acceptance:

- The Notion connect page opens Notion's own sign-in; nothing is created or pasted at Notion, and the account is named as the person names it on the connect page, as for Miro.
- The account's resources are the teamspaces the person has joined (the first ten Notion lists), each named as Notion names it, plus one resource "Private" for their private pages.
- After the upgrade, a Notion account connected with an internal connection token reaches nothing and says it was connected a way Notion no longer offers; its owner reconnects it.
- The connect page says that the agent acts as the person in Notion and that the teamspace limit is a filter, not a proof.

## Choose a mission's Notion pages by teamspace or Private

status: proposed
requires: mission, account, resource
delivers: each-hand-gives-less
spec: ../spec/vaubaan-gateway-02-domain.md#22-definitions
acceptance:

- The mission's Notion picker lists the account's teamspaces and Private, each ticked as a whole; no page is listed one by one.
- A page created or moved into a chosen teamspace is reached without editing the mission.
- With "future" on, a teamspace the person joins later enters the mission at the next discovery.

## Let my agent work in Notion only in the mission's teamspaces

status: proposed
requires: mission, resource
creates: event
spec: ../spec/gateway-risk-model.md
acceptance:

- A search answers only the pages Notion places in the mission's teamspaces or Private; the others are dropped without being counted.
- A call on a page Notion places in another teamspace, or whose place Notion does not give, is refused and changes nothing in Notion.
- The tools listed are Notion's page, database and comment tools only: no calendar, agent session, connected-app search or directory tool.
- Every call is recorded in the mission log with the teamspace it was filtered on.

## Let my agent build databases, their properties and views in the mission's teamspaces

status: proposed
requires: mission, resource
creates: event
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog
acceptance:

- Creating a database (title, icon, properties, relations one-way or two-way to a database of the mission) touches `notion.database-create`, and adding a view (table, board grouped by a property, list, calendar, timeline on a date property, gallery) touches `notion.view-create`; at Careful neither waits for a yes.
- Adding, renaming or describing properties and options touches `notion.schema-update`, which waits for a yes at Careful; a two-way relation touches it on the related database too.
- Removing a property or an option also touches `notion.schema-delete`; an option is never removed because a call left it out, and a property's type is never changed in place.
- The four permissions sit in a macro-action "Build databases", except `notion.schema-delete`, which sits in Reorganize.
- The tools match, argument for argument, the ones built on the internal connection in commit a161877a (branch `let-my-agent-build-my-notion-databases`, never merged), whose tests restate these criteria.
