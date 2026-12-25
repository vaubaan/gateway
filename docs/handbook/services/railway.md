---
title: Railway plugin
tracks:
  - plugins/railway/src/
  - plugins/railway/README.md
last_reviewed: 2026-12-18
---

# Railway plugin — handbook

`@vaubaan/plugin-railway` rewraps Railway's MCP server (`mcp.railway.com`, tools frozen in
`src/upstream-tools.json`, [ADR](../../decisions/rewrap-official-mcps.md)) and adds GraphQL variable
tools. Resource: one environment of a Railway project (`environments.ts`), ref `project:environment`.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/resource-types.ts` and `src/actions.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  ▸ Read the account and the list of projects
│  ▸ Create a new Railway project
│  ▸ Invoke the Railway agent (conversational meta-tool)
└─ project  · sorted by rules or by hand
   └─ environment  · sorted by rules on name (`*/production`) or by hand; rule field: environment
         ▸ Read services, deployments and statuses
         ▸ Read the logs of a deployment
         ▸ Read environment variables (including secrets)
         ▸ Redeploy a service or accept staged changes (deploy)
         ▸ Create, modify or delete an environment variable
         ▸ Replace every environment variable in bulk (replace=true)
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/railway/src/call.ts) — pure, security-critical:
  `resolveTarget` alone decides project, environment and service; `readVariableWrite`; the id
  grammars. [`src/parts.ts`](../../../plugins/railway/src/parts.ts) declines what they refuse.
- [`src/execute.ts`](../../../plugins/railway/src/execute.ts) — `pinTarget` rewrites the target from
  the resolved call, never from the arguments.
- [`src/credential.ts`](../../../plugins/railway/src/credential.ts) — token check at paste,
  `explainMcpRefusal`.
- [`src/custom-tools.ts`](../../../plugins/railway/src/custom-tools.ts) — the GraphQL variable
  tools.

## SDK 6: parts, use cases and default limits

The plugin declares SDK 6 alone ([porting guide](../plugin-sdk-6-porting.md)). The tree: **`account`**, the root, listed first by
discovery with the constant ref `account` (a workspace token reaches one workspace, an account
token every workspace of its account: no one id names either); **`project`** under it; and each
project's **`environment`**s under the project, ref `project:environment` as in 5.x, their
Railway name in the free-text rule field `environment`. Default rules: an environment named
`production` in `protected`, the others in `work`; every project in `projects` (a label holds
one type). All start with no rights. A project without environments is listed alone.

[`src/parts.ts`](../../../plugins/railway/src/parts.ts) first reads the call as `execute` does
(`call.ts`: `resolveTarget`, `readVariableWrite`) and declines what it refuses with the same
sentence (the order is below). Then:

- the account tools (who is signed in, the project list, project creation) are one part on the
  root; a creation names the project it makes (`creates`); a missing root is declined "the
  account's root is unknown";
- every project call lands in the environment its `environmentId` names. `list-services` reads
  every environment of the project, one part each (its upstream takes no environment), and so
  does the agent when the call names none;
- a read of the logs or the variables also carries `read-runtime`, a replacement of every
  variable adds `bulk-variables-replace`, and Railway's agent carries its session on the root
  plus a deploy, a variable write and a replacement in each environment it reaches.

Before any part, `parts` declines what the reader refuses, in this order and with the sentence
`execute` refuses with: an unknown tool (`TOOL_KIND`), an undeclared or unbound argument, the
target (`resolveTarget`), the variables written (`readVariableWrite`), a project with no
environment listed, and for `list-services` an environment of the project that is not a Railway
id (`plugin.test.ts`, "refusals come in the reader order"). The 5.x classifier, catalog, paths
and data model are gone (lot 7).

A discovery stopped at `RAILWAY_MAX_PROJECT_PAGES` pages while Railway still answers
`hasNextPage` returns `truncated: true`: the host marks no project it did not see as gone.

The actions keep their 5.x ids; the catch-all `railway.uncategorized-write` drops
(migration 0083's frozen inputs). The demo's environments carry the project, environments and services
in their metadata, as discovery stores them: the reader binds `serviceId` to them.

Use cases ([`src/demo.ts`](../../../plugins/railway/src/demo.ts), the invented Nordwind account),
one agent running one project on a heavy working day:

| Use case                                                          | Calls per run                        | Runs |
| ----------------------------------------------------------------- | ------------------------------------ | ---- |
| Watch a deploy on staging: its status and its deployments         | get status, list deployments         | 10   |
| Read the logs of the API in production to find an error           | get logs                             | 6    |
| Redeploy the worker on staging after a fix                        | redeploy                             | 4    |
| Release to production: accept the staged changes, check status    | accept deploy, get status            | 2    |
| Set a variable on staging for a feature under test                | list variables, upsert variable      | 3    |
| Rotate a key of the API in production                             | list variables, upsert variable      | 1    |
| Replace every variable of the worker on staging from a fresh file | upsert variables (replace)           | 1    |
| Delete a variable no build reads any more                         | delete variable                      | 1    |
| Find who is signed in, the project and its services               | whoami, list projects, list services | 2    |
| Create a project for a new service                                | create project                       | 1    |
| Ask Railway's agent to scale the worker on staging                | railway agent                        | 1    |

**The rule of the default limits** (common to lot 8, from the risk model
[§4.6](../../spec/gateway-risk-model.md#46-rows-templates-and-default-limits)): the busy day of
the use cases (calls with a part of the action), times ×2 in row 1, ×1.5 in row 2, ×1.25 in
row 3, ×1 in row 4, rounded up to the next number of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25,
30, 40, 50, 60, 80, 100, … The templates then multiply it by ×1, ×3 and ×10 (Careful,
Trusting, Autonomous). The rate ceilings are Railway's speed, unchanged.

| Action                   | Row | Busy day | Headroom | Default limit |
| ------------------------ | --- | -------- | -------- | ------------- |
| `read-account`           | 2   | 4        | ×1.5     | 6 per day     |
| `read-runtime`           | 1   | 34       | ×2       | 80 per day    |
| `read-logs`              | 1   | 6        | ×2       | 12 per day    |
| `read-variables`         | 2   | 4        | ×1.5     | 6 per day     |
| `deploy`                 | 3   | 7        | ×1.25    | 10 per day    |
| `upsert-variable`        | 3   | 7        | ×1.25    | 10 per day    |
| `bulk-variables-replace` | 4   | 2        | ×1       | 2 per day     |
| `create-project`         | 3   | 1        | ×1.25    | 2 per day     |
| `agent-action`           | 3   | 1        | ×1.25    | 2 per day     |

## Invariants

- **Every forwarded id is bound to the mission's project `P`**: the token reaches every project of
  the workspace. `environmentId` must be in `metadata.environments` of `P`, `serviceId` in
  `metadata.services`. A resource with no list (older discovery) is denied until refreshed, never
  read as "no service".
- `P` is `projectId` if it names a mission resource by its ref **or its exact display name** (the
  Railway project name; no case folding, no prefix), else the project whose environments contain
  `environmentId`, else denied, even on an account of one project. The request always carries `P`'s
  id, never the name given. A name resolves among the projects the mission reaches first
  (`resourceByName`, `PartsAccount.reached`, 8.2.0, P923): a project of the same name outside the mission
  changes nothing for a mission project, and a name no mission project bears is refused to the agent as an id no project bears (`unknownResource`, the gateway answers `label-not-in-mission`), whatever the account holds; when exactly one project outside the mission bears it, the split lands on that project, which the gateway refuses the same, and only the "reach this resource" request the person answers names it. A value that is no id but printable text of at most 256 characters (`givenName`) is declined as an id no project bears; only other values are malformed. A
  name two mission projects share is refused naming their ids (ask for the id).
- `locateProject` (via `resolveTarget`) is the one resolver for `parts` and `execute`: a lookup
  added on one side only sends a project the parts did not name.
- No refusal of a target names or counts a project: `parts` sees every project of the account, so
  a refusal repeats only what the agent gave and points to `list-projects`, which answers within
  the mission (handbook plugin-sdk-6-porting, "What a refusal of parts() says").
- **`list-projects` never reaches Railway**: it answers the mission's projects from `ctx.resources`
  (id, name, environments, services). Railway's answer is free text over every project
  the token sees; filtering it would trust its format to keep the others out. A project created
  after discovery shows up once it is a resource (created hook or refresh).
- Two schemas: the declared one (what the agent reads) gives every project-scoped tool a `projectId`
  (`accept-deploy` gains one for routing); the forward one (frozen upstream, custom tools' own)
  decides where the resolved id is sent (`forwardTakesProjectId`). Deriving the forward set from the
  declared schemas would send `projectId` to `accept-deploy`, whose upstream schema is closed.
- Account-level tools (`whoami`, `list-projects`, `create-project`) declare no `projectId`: one
  given there is refused as undeclared, never forwarded unread.
- **Ids that cannot be bound are refused** and left out of the schema (`UNBOUND_ARGUMENTS`):
  `deploymentId` and the agent tool's `threadId`. `get-logs` reads the latest deployment of a bound
  service; every `railway-agent` call starts a new conversation. A test checks no other id-like
  argument is left unbound.
- Undeclared arguments are denied in `parts` and `execute`
  ([ADR](../../decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md)); `projectId`
  is rewritten only where the schema takes it. Ids travel as JSON-RPC arguments or GraphQL variables
  of a constant document, never a URL.
- `bulk-variables-replace` is a part of `upsert-variables` when `replace` is anything but absent
  or `false` (a non-boolean is not trusted to mean "no"), when `variables` is empty or not an
  object, and always of `railway-agent`.
- `railway-agent` is unbound (`unboundTools`): unavailable on an account that sees the gateway's own
  project (`RAILWAY_PROJECT_ID`), since free text cannot be held to the mission's projects.
- **The tree** (SDK 6, `src/resource-types.ts`): the account is the root, its projects under it,
  each project's environments under the project. Only the agent's session (`agent-action`) is a
  part on the root: its three other actions are parts on the environment, so asking Railway's
  agent also needs deploy and variable rights on that environment's label, as its description
  says.

## Traps

- **A resource is an environment, the split reads projects** (Lot 7, settled 2026-12-13):
  discovery and the created-project hook list one resource per environment (`environmentResources`:
  ref `project:environment`, the level `environment` qualified by `project`, name `project/env`,
  `metadata` the project, the `environment` name, every environment and service of it). `parts`
  and `execute` read them back as projects (`projectsOf`) before `resolveTarget`, so every binding
  check is the project one. The part is on the environment the call's `environmentId` names: the
  call lands in that environment's label. Since 7.0.0 every project call names one
  (P715 §3.4): `list-deployments`, `get-status` and `get-logs` require `environmentId` (declared
  required, refused without it: Railway would read a default environment or all of them), and
  `list-services`, whose upstream takes the project only, has one part per environment of
  the project (`metadata.environments`), so the mission needs every one of them; none known, it is
  refused. Services not recorded stay unknown in the project view (no `services` key): the refusal asks for
  a refresh. The instance's own project (`VAUBAAN_SELF_RESOURCES=railway:<projectId>`) covers each
  of its environments (`isSelfResource` reads the top ref). An account connected under the
  project grant lists environments at its next discovery; its project items go stale, and the
  labels migration writes each project rule with its environment form (`P:*`, `p/*`). Rules
  sort environments by the `environment` field (`fields.environment`: `production`, `staging`, any
  name Railway gives); the default rules put `environment` = `production` in Protected, then
  `name *` in Work.
- The created-project hook trusts an undocumented answer: exactly one object whose `id` passes the
  grammar and whose `name` is the one asked; otherwise the project waits for discovery. One created
  by `railway-agent` always waits for a refresh.
- `User-Agent` is always `vaubaan-gateway`: Cloudflare in front of the MCP server refuses some
  defaults (error 1010).
- On an MCP auth failure the token is probed on the GraphQL API: refused there → 401 (rejected
  credential); accepted → 403 "not permitted", so a healthy account is not marked expired.

## Outside the repo

- A **workspace token** (Account settings → Tokens, one workspace, recommended) or an account token
  ("No workspace": every workspace). Project tokens are not accepted (one environment of one
  project). No scope, no expiry exposed; removal is by hand on the same page.
- Railway documents its MCP server for OAuth and CLI sign-in only; the workspace token was checked
  against it (2026-10-14), the account token not.

## Debug

- `projectId: argument missing` → no `projectId`, no `environmentId`; `list-projects` gives them.
- `environmentId: '…' is not a known environment of one Railway project` → an `environmentId`
  found in no project: created after discovery (refresh resources), or mistyped.
- `projectId: '…' names more than one Railway project` → duplicate names (e.g. across
  workspaces); pass the id.
- `not an environment/service of railway project` → another project's, or created after discovery
  (refresh); `… are unknown` → resource predates the metadata field (refresh once).
- `action-not-granted` naming
  `bulk-variables-replace` → `replace` set, empty `variables`, or a `railway-agent` call.
- `UpstreamAuthError` on every call → token deleted at Railway, or an account made through the
  Railway Auth app of an earlier build: reconnect with a token.
