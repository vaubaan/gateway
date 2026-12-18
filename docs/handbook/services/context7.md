---
title: Context7 plugin
tracks:
  - plugins/context7/src/
  - plugins/context7/porting/
last_reviewed: 2026-12-18
---

# Context7 plugin — handbook

`@vaubaan/plugin-context7`: Context7's two documentation tools (`resolve-library-id`,
`query-docs`) under a mission, with no key in an env variable or `.mcp.json`. A rewrap of
`https://mcp.context7.com/mcp` for the tools, the REST API (`https://context7.com/api`) for the
rest ([rewrap-official-mcps](../../decisions/rewrap-official-mcps.md)). Rules common to every
plugin: [services README](README.md).

> The resource tree below is the 5.x one, regenerated when 5.x is removed; the SDK 6 tree is in [SDK 6: tree, use cases and default limits](#sdk-6-tree-use-cases-and-default-limits).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
teamspace  · root, the account itself
│  (no action: nothing reaches the teamspace)
└─ library index  · sorted by by hand
   │  ▸ Ask Context7 about library documentation
   │  ▸ Uncategorized write
   └─ library
```

<!-- resource-tree:end -->

## Start here

- [`src/classify.ts`](../../../plugins/context7/src/classify.ts) — `readCall`, the one reader.
- [`src/execute.ts`](../../../plugins/context7/src/execute.ts) — JSON-RPC call, error probe,
  discovery.
- [`src/usage.ts`](../../../plugins/context7/src/usage.ts) — the usage endpoint, `isQuotaSpent`.
- [`src/upstream-tools.json`](../../../plugins/context7/src/upstream-tools.json) — the verbatim
  `tools/list`; a tool Context7 adds later is refused until modelled.

## Invariants

- One resource per account, constant ref `docs`: no REST answer names the teamspace. `library`
  stays an entity so the audit names the library read; `resolve-library-id` is always `[*]`.
- One risk for both tools, with the vector of a documentation read (`reversible`, `single`,
  `data`, `free`, `internal`: row 1, harmless). The disclosure of the agent's free text to a
  third party that keeps queries 30 days is said in the reason and the narrative; until
  2026-11-13 the vector priced it as `irreversible`, which put a read in "Cannot be repaired".
- No identifier reaches a URL (one `POST` to a constant URL), so the identifier proof runs with
  `pathIdentifiers: { none }`; `libraryId` still has a grammar because it lands in a slice.
- The gateway does not check that a library exists or that the key may read it: teamspace policies
  decide, Context7 answers 404/403.
- **Nothing reaches the root** (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):
  the root word is "teamspace". The docs lookup stays at the index, not at root, though the
  index is the account's only resource: it carries the teamspace's private sources (P715). The
  group and the fallback sit at `index`; the root card shows "nothing reaches the teamspace".

## SDK 6: tree, use cases and default limits

- **Tree** ([`src/resource-types.ts`](../../../plugins/context7/src/resource-types.ts)): the
  teamspace is the root, its library index the one type under it. Discovery lists both: the
  teamspace with the SDK's `ACCOUNT_ROOT_REF` (`account`: no Context7 answer names it), then
  the index `docs` with `parent: account`. A library is no type: nobody sorts libraries by hand. Both
  tools are one part on the index, action `context7.query-docs`
  ([`src/parts.ts`](../../../plugins/context7/src/parts.ts), read by `readCall`); nothing
  reaches the teamspace. `resolveIndex` skips the teamspace, so the root beside the index is
  never "two resources".
- **Porting table** ([`porting/action-ids.yaml`](../../../plugins/context7/porting/action-ids.yaml)):
  `context7.query-docs` keeps its id; the fallback `context7.uncategorized-write` falls (`tombe`).
- **Use cases** ([`src/demo.ts`](../../../plugins/context7/src/demo.ts), replayed by
  `tests/unit/sdk6.test.ts`): checking an API while coding (resolve, two lookups, 50 runs on a
  heavy coding day) and reading migration notes before an upgrade (resolve, three lookups,
  3 runs).
- **The rule of the margin** (lot 8, from risk model §4.6): default limit = the busy day of
  the use cases × 2 (row 1), × 1.5 (row 2), × 1.25 (row 3), × 1 (row 4), rounded up in
  1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300,
  400, 500… The busy day is a heavy working day, not an average one. Templates then multiply
  by ×1, ×3, ×10. The rate ceiling is the service's speed and does not follow this rule.

| Action                                                           | Row | Busy day | ×   | Default limit | Rate ceiling  |
| ---------------------------------------------------------------- | --- | -------- | --- | ------------- | ------------- |
| Ask Context7 about library documentation (`context7.query-docs`) | 1   | 162      | 2   | 400 per day   | 20 per minute |

- **Why this margin.** A read changes nothing at the service and costs nothing within the
  plan: row 1, twice the day. What really bounds a key is its monthly Context7 quota, which
  the executor reports as a 429 once it is provably spent.

## Traps

- **Failures arrive as tool results on HTTP 200** (`isError: true`): a bad key answers 200 "Invalid
  API key" while `GET /api/v2/usage` answers 401. The executor never parses the text: it probes the
  usage endpoint (401/403 → `UpstreamAuthError`; 429 or quota provably spent →
  `UpstreamHttpError(429)`; else a plain `Error` quoting at most 300 characters).
- **The server accepts argument aliases** its schema does not declare (`userQuery`, `question`,
  `libraryID`, `libraryName` on `query-docs`…): an alias would carry a library past the classifier,
  so the closed surface refuses them. A test pins each one.
- Quota provably spent: Free plan with `requests >= includedInPlan`, or a teamspace spending limit
  reached. A paid plan past its included requests is billed overage, not blocked.
- The server is stateless: no `initialize`, the key is a header on each request, the answer is an
  SSE frame. If it ever becomes stateful or changes auth, fall back to REST alone.
- The MCP client is the SDK's (`CONTEXT7_MCP_SERVER`, `session: 'never'`: the server is stateless).
- Left out on purpose: adding libraries (sends company content) and `PATCH /v2/policies` (changes
  what every key of the teamspace reaches).

## Outside the repo

- Key created at `https://context7.com/dashboard`, API Keys: no permission choice, no documented
  expiry, no revocation endpoint (revocation in the dashboard is immediate).
- The key's quota is shared by every mission and any other use: on a paid plan, set a spending
  limit in the teamspace; recommend its library filter (verified libraries, minimum trust score)
  against look-alike ids.
- Upstream facts come from live calls (2026-10-16) and the open-source server
  `github.com/upstash/context7`, assumed to be the hosted one.

## Debug

- `libraryId: malformed Context7 library id.` → a leading `/`, 1 to 4 segments, no `..`.
- A `query-docs` refused for an argument → an upstream alias; use `libraryId` and `query`.
