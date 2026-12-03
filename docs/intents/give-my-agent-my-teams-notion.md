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

- The Notion connect page opens Notion's own sign-in; nothing is created or pasted at Notion, and the account is named after the person and the workspace they chose there.
- The account's resources are the teamspaces the person has joined, each named as Notion names it, plus one resource "Private" for their private pages.
- After the upgrade, no Notion account connected with an internal connection token remains, and the Notion page asks to connect again.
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
