# `@vaubaan/plugin-notion`

Notion as a Vaubaan Gateway plugin: a rewrap of Notion's MCP server (`https://mcp.notion.com/mcp`),
connected as the person who signs in at Notion, with **one resource per teamspace they joined, and
one for their private pages**. Search, read, create and edit pages, query and change databases,
comment — inside the mission's spaces.

- **The limit is a filter, not a proof.** Before each call, the gateway asks Notion where its pages
  are (Notion's search by teamspace, the private page list, the chain of parents) and refuses what
  Notion does not place in the mission. A page just moved out of a teamspace can still be reached
  until Notion's search follows. The owner accepted it on 2026-12-03
  ([ADR](../../docs/decisions/notion-resource-is-a-teamspace-filtered-not-proven.md)).
- **The agent acts as the person**: pages, edits and comments carry their name, and a mention may
  notify. Notion lists at most ten joined teamspaces; the person signs in again at least every 180
  days.
- **What it lets an agent do, permission by permission**: its page,
  [vaubaan.com/plugins/notion](https://vaubaan.com/plugins/notion). Generated from this folder.
- **How it is modelled, and why**: handbook
  [`docs/handbook/services/notion.md`](../../docs/handbook/services/notion.md).

## Refreshing Notion's tool list

```bash
npm run capture-upstream-tools --workspace @vaubaan/plugin-notion
```

Signs in once in a browser, reads `tools/list` only, revokes the grant and rewrites
`src/upstream-tools.json`.

## Tests

```bash
npx vitest run plugins/notion
```

No test calls the service, and none needs a credential.
