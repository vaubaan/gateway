---
title: Vercel plugin
tracks:
  - plugins/vercel/src/
  - plugins/vercel/README.md
last_reviewed: 2026-12-18
---

# Vercel plugin — handbook

`@vaubaan/plugin-vercel` rewraps Vercel's MCP server (`mcp.vercel.com`, tools frozen in
`src/upstream-tools.json`) and adds REST tools ([ADR](../../decisions/rewrap-official-mcps.md),
amendment 2026-11-20: the first reads never reach the MCP server). Resource: the project; in
SDK 6 its environments are resources under it (production, preview, development).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
team  · root, the account itself
│  ▸ Read the team and its project list
│  ▸ Look up the docs and domain prices
└─ project  · sorted by rules on name (`web-*`) or by hand
   │  ▸ Read project metadata
   │  ▸ Read deployments + build/runtime logs
   │  ▸ Read env vars (encrypted values only)
   │  ▸ Read firewall / WAF configuration
   │  ▸ Trigger a deployment
   │  ▸ HTTP fetch to a Vercel deployment URL
   │  ▸ Mint a deployment-protection bypass token
   │  ▸ Read env vars in plaintext (`decrypt=true`)
   │  ▸ Write / update / delete env vars
   │  ▸ Write env var on every env in one call (prod included)
   │  ▸ Toggle the project firewall on/off
   │  ▸ Create / update / remove a custom firewall rule
   │  ▸ Add / remove an IP blocking rule
   │  ▸ Update project settings (framework, build cmd, node version, root dir)
   │  ▸ Attach / verify / detach a custom domain
   │  ▸ Uncategorized Vercel write
   └─ environment
```

<!-- resource-tree:end -->

This tree is still the 5.x one, read from `src/paths.ts` and `src/risk-catalog.yaml`: the generator regenerates it from `resourceTypes` when 5.x is removed (lot 7, step 10). Until then the SDK 6 tree is in [SDK 6: parts, use cases and default limits](#sdk-6-parts-use-cases-and-default-limits).

## Start here

- [`src/classify.ts`](../../../plugins/vercel/src/classify.ts) — `resolveProject` (id or name),
  the id grammars, `readDeploymentTargets`, `vercelEnvOf`, `UNBOUND_TOOLS`.
- [`src/tools.ts`](../../../plugins/vercel/src/tools.ts) — the declared schema an agent reads
  (`projectId` added, `teamId` never required) and the forward schema (`toolAcceptsArgument`).
- [`src/credential.ts`](../../../plugins/vercel/src/credential.ts) — `vercelAuth` (the mode from
  the field there), `verifyVercelToken`, the two alternatives.
- [`src/execute.ts`](../../../plugins/vercel/src/execute.ts) — `pinArgs`, `bindDeployments`,
  `executeRestRead`; [`src/discovery.ts`](../../../plugins/vercel/src/discovery.ts) — the team,
  its projects and their environments, `discoverOneProject` for a project token;
  [`src/vercel-call.ts`](../../../plugins/vercel/src/vercel-call.ts) — `rest`, the one REST
  request both use; [`src/rest-reads.ts`](../../../plugins/vercel/src/rest-reads.ts)
  — the reads served without the MCP server, in both modes;
  [`src/preview-fetch.ts`](../../../plugins/vercel/src/preview-fetch.ts) — `web_fetch_vercel_url`
  of a project-scoped account.
- [`src/redact.ts`](../../../plugins/vercel/src/redact.ts) and
  [`src/project-redact.ts`](../../../plugins/vercel/src/project-redact.ts) — redaction of metadata
  reads.

## SDK 6: parts, use cases and default limits

The plugin declares SDK 6 beside its 5.x classifier, which goes when 5.x is removed
([porting guide](../plugin-sdk-6-porting.md)). The tree: **`team`**, the root, listed first by
discovery (its ref the account's team id; for a token scoped to one project, the `accountId`
Vercel files the project under, else the constant `account`); **`project`** under it; and each
project's three **`environment`**s, `production`, `preview`, `development`, listed under it
(ref `prj_web:production`). An environment is a type of its own because production and preview
in one project do not carry the same stakes (risk model
[§2.3](../../spec/gateway-risk-model.md#23-rule-fields-and-default-rules), supervisor 2026-12-18): each lands
in its own label. Default rules: an environment named `production` in `protected`, the others
in `work`; every project in `projects` (a label holds one type). All start with no rights.

[`src/parts.ts`](../../../plugins/vercel/src/parts.ts) first runs `readCheckedVercelCall`
(`classify.ts`, the reading `classifyVercel` writes its slices from): `readVercelCall`, the one
`execute` sends from (tool, project, deployments, the environments of a `target`), then the env
var id and domain grammars and the undeclared arguments, which `execute` applies too. It declines
what that refuses with the same sentence. Then:

- the team tools (docs, teams, projects, registrar) are one part on the team; a missing root is
  declined "the account's root is unknown";
- `deploy_to_vercel` is `deploy` on the production environment (the tool takes no target);
  `upsert_env_var` is `env-var-write` on each environment of its `target` (all three when absent
  or `[]`; `execute` always sends the environments read: absent or `[]` goes out as all three, never left
  to Vercel's default nor sent as given),
  `delete_env_var` on all three (Vercel removes it everywhere whatever the hint); a write on more
  than one environment adds `env-var-fan-out` on the project;
- every other call names no environment and is a part on its project (§3.1). A read there also
  carries `read-project`, and a fetch of a deployment `read-deployment` too: the reads it assumed
  in 5.x through co-matching patterns, so no label reads deployments or variables without them.

The actions keep their 5.x ids and splits (checked sample by sample against the 5.x classifier);
`deploy` and `env-var-write` move to the environment and keep one set of facts, production's
(costly, public for a deploy); the catch-all `vercel.uncategorized-write` drops
(migration 0083's frozen inputs).

Porting notes, read by the release's migration (lot 7, Refacto decision 2026-12-20; handbook
plugin-sdk-6-porting, "Qualified rights"):

- SDK 6 refuses service labels: the plugin no longer declares prod, preview and development on
  the path, and `env` is no longer a rule name. `risk-catalog.yaml` keeps `acceptable_in_envs`
  and `vector_overrides.prod` as the record of the qualified ids stores hold, until the 5.x
  members go; no SDK 6 gateway reads them. The 5.x classifier still emits the `env[<label>]`
  segment, so the `env` level stays in `paths.ts`.
- [Migration 0083's frozen inputs](../../../apps/gateway/migrations/inputs/0083/inputs.json) convert each
  qualifier to a label on the environment resources under each project, one rule on their
  name: `prod` to `production` (`name is production`), `preview` to `preview`, `development`
  to `development`. A right `vercel[<env>].<risk>` goes to that label only, never to the whole
  project, and several rights meeting on one action keep the strictest.
- vercel's `account_labels` rows of the `env` level are deleted, not turned into a field: the
  environment is a type discovery lists.
- A label offers the actions of its type only (risk model §4.7, Refacto 2026-12-20): `deploy`
  and `env-var-write` are actions of the environment, so a label of projects cannot hold them,
  and saving such a right is refused. A 5.x project label holding `vercel.deploy` held a right
  no call could use; the release's migration drops it.

Use cases ([`src/demo.ts`](../../../plugins/vercel/src/demo.ts), the invented Nordwind team),
one agent shipping one web project on a heavy working day:

| Use case                                                                 | Calls per run                                                         | Runs |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------- | ---- |
| Check the preview of a push: its build, its logs, its page, its comments | list deployments, get deployment, build logs, fetch URL, list threads | 12   |
| Read the runtime logs of production to find an error                     | runtime logs, get deployment                                          | 6    |
| Give a reviewer a link to a protected preview                            | bypass link                                                           | 2    |
| Set a variable on preview for a feature under test                       | list env vars, upsert (preview)                                       | 4    |
| Deploy the project to production                                         | get project, deploy                                                   | 3    |
| Read a key in clear, then write its new value on every environment       | list env vars (decrypt), upsert (all)                                 | 1    |
| Delete a variable no build reads any more                                | delete env var                                                        | 1    |
| Change the build command of a project                                    | get project, update settings                                          | 1    |
| Check a domain, add it to the project and verify it                      | check domain, list domains, add domain, verify domain                 | 1    |
| Read the firewall, block an address and add a rate rule                  | firewall config, IP blocking, firewall rule, toggle firewall          | 1    |
| Find the team and the project to work on, and read the docs on a setting | list teams, list projects, search docs                                | 2    |

**The rule of the default limits** (common to lot 8, from the risk model
[§4.6](../../spec/gateway-risk-model.md#46-rows-templates-and-default-limits)): the busy day of
the use cases (calls with a part of the action), times ×2 in row 1, ×1.5 in row 2, ×1.25 in
row 3, ×1 in row 4, rounded up to the next number of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25,
30, 40, 50, 60, 80, 100, … The templates then multiply it by ×1, ×3 and ×10 (Careful,
Trusting, Autonomous). The rate ceilings are Vercel's speed, unchanged.

| Action                   | Row | Busy day | Headroom | Default limit |
| ------------------------ | --- | -------- | -------- | ------------- |
| `read-account`           | 1   | 4        | ×2       | 8 per day     |
| `read-public`            | 1   | 3        | ×2       | 6 per day     |
| `read-project`           | 1   | 83       | ×2       | 200 per day   |
| `read-deployment`        | 1   | 72       | ×2       | 150 per day   |
| `read-env-var`           | 1   | 5        | ×2       | 10 per day    |
| `read-env-var-plaintext` | 2   | 1        | ×1.5     | 2 per day     |
| `fetch-deployment-url`   | 2   | 12       | ×1.5     | 20 per day    |
| `mint-bypass-token`      | 2   | 2        | ×1.5     | 3 per day     |
| `deploy`                 | 3   | 3        | ×1.25    | 4 per day     |
| `env-var-write`          | 3   | 6        | ×1.25    | 8 per day     |
| `env-var-fan-out`        | 3   | 2        | ×1.25    | 3 per day     |
| `project-settings-write` | 3   | 1        | ×1.25    | 2 per day     |
| `firewall-read`          | 1   | 1        | ×2       | 2 per day     |
| `firewall-write`         | 2   | 1        | ×1.5     | 2 per day     |
| `firewall-rule-write`    | 2   | 1        | ×1.5     | 2 per day     |
| `ip-rule-write`          | 2   | 1        | ×1.5     | 2 per day     |
| `domain-write`           | 3   | 2        | ×1.25    | 3 per day     |

`deploy` counts calls, one deploy a call: four production releases a day under Careful, twelve
under Trusting.

## Invariants

- **Environment axis**: the project spans three environments, so a label of the project cannot say
  one. In SDK 6 each environment is a resource under its project (`<project>:production`), and a
  write lands on the environments its call names: a variable without `target` on all three plus
  the fan-out, a delete on all three whatever the hint (`parts.ts`). The 5.x service labels are
  gone; their qualified rights convert to environment labels (porting notes above).
- **The account's top level** (`CredentialCheck.top`, 4.6.0): `team <slug>` for a team token,
  `project <name>` for a token scoped to one project.
- **Slices walk the data model**: deployments and env vars sit under `env` (`project[p].env[e].…`).
  The deployment, log and env-var reads and the bypass-token mint do not know their environment and
  emit `env[*]` (`get_runtime_logs` names it when its `environment` filter does); in SDK 6 they are
  parts on the project. The catalog's `project[**]` patterns match with or without the `env`
  segment.
- **Two modes, read from the field the host kept** (`vercelAuth`; the form's choice is not stored):
  `team_id` → team mode, every account made before 2026-11-11 included, no migration;
  `project_id` → project mode. Both or neither is a host bug (plain `Error`).
- **The team is pinned to the credential**: a `teamId` argument other than the credential's is
  refused on every tool; the sent value always comes from the credential.
- **Project mode** ([ADR amendment 2026-11-11](../../decisions/one-place-to-authorize-services-token-first.md)):
  every `teamId` argument is refused, the right one included; REST requests carry no `teamId`
  (Vercel infers team and project from the token); a resolved project other than `project_id` is
  refused, so a mission holding two projects cannot reach the second through this account.
  Nothing of this account reaches Vercel's MCP server (see Traps): only the REST reads below and
  `web_fetch_vercel_url` run. Every other rewrapped tool is declared `unavailableTools` of the
  "One project" alternative (4.8.0, `credential.ts`): the host leaves it out of `tools/list` when
  no team account of the mission runs it, and refuses a call `tool-unavailable` naming the team
  account as the way; the executor still refuses it before any request (`projectModeRefusal`),
  for a gateway older than SDK 3.4. A
  deployment lookup skips the `ownerId` check (no team to compare) and keeps the `projectId` one.
  Discovery still keeps the project's `accountId` as `team_id`, for display only.
- **Reads served without the MCP server, both modes** (`REST_READ_TOOLS`,
  [`src/rest-reads.ts`](../../../plugins/vercel/src/rest-reads.ts)): `get_project`
  (`GET /v9/projects/{id}`), `list_deployments` (`GET /v6/deployments?projectId=…`, 20 per page,
  `pagination.next` as the next `until`), `get_deployment` (the binding lookup's own answer) and
  `get_deployment_build_logs` (`GET /v3/deployments/{id}/events?follow=0&direction=backward`, at
  most 1 000 lines, reduced to `created`/`type`/`text`, oldest first), under `teamId` in team mode;
  same names, declared schemas, classification and redaction. `list_projects` makes no request: it
  answers the mission's projects of the account from the resources (`id`, `name`, `framework`,
  team), so the names it lists are the names `projectId` accepts.
- **`web_fetch_vercel_url` in project mode** (4.7.0, `preview-fetch.ts`): served by the plugin.
  The URL's host is bound like any deployment argument, then `GET /v9/projects/{id}` gives the
  project's "Protection Bypass for Automation" secret (the key of `protectionBypass` whose `scope`
  is `automation-bypass`), sent as `x-vercel-protection-bypass`; then one GET of the page, https on
  the default port (a port is refused, `http:` is upgraded), no redirect followed (the `Location`
  is answered; the next call is bound again), no `authorization` header: the API token never goes
  to the deployment's host. Answer: `url`, `status`, a few headers (`content-type`, `location`,
  `x-robots-tag`, cache ones; never `set-cookie`), `body` as text cut at 1 MB with `truncated`. A
  401 without a secret is refused with where the owner creates one; with a secret, a 401 is the
  page's answer. The secret never reaches the agent. Team mode still forwards to the MCP server.
- **A project is named by its id or its name** (`resolveProject`): the resource's `ref` (`prj_…`)
  or its `displayName` (Vercel's project slug, as discovered); a name two projects of the team share
  is declined exactly as a name no project bears (`unknownResource`): telling them apart would say
  a second project exists; the agent calls again with the id. The slice and every request carry the id. A project tool without
  `projectId` is refused, even on an account of one project; no refusal names or counts a project:
  `parts` sees every project of the team, so a refusal repeats only what the agent gave and points
  to `list_projects` (handbook plugin-sdk-6-porting, "What a refusal of parts() says").
- **Declared schema ≠ forward schema** (`tools.ts`): every project-rooted rewrapped tool declares
  `projectId` to the agent even when Vercel's schema lacks it (`get_deployment`, the URL tools),
  and no tool lists `teamId` as required. What is sent follows the frozen upstream schema
  (`toolAcceptsArgument`): a `projectId` Vercel's closed schema lacks only selects the project.
- **Teamless rewrapped tools** (team mode): those that cannot carry `teamId`
  (`TEAMLESS_UPSTREAM_TOOLS`) are forwarded only when they read no team data or after their
  deployment is resolved under the pinned team; any other teamless tool is refused
  (`tests/unit/team-pin.test.ts` checks the list against the schemas).
- **Deployment binding**: a rewrapped tool declaring `idOrUrl`, `deploymentId` or `url` is forwarded
  only after `GET /v13/deployments/{…}?teamId=<pinned>` returns the resolved project. A 404, 403, an
  answer without `projectId` (a foreign deployment's reduced view) or another project is a refusal;
  ids are replaced by the verified id and `url` re-serialised. The deployment slice segment is not
  proof of ownership.
- Thread-addressed toolbar tools are left out (`excludedTools`, `UNBOUND_TOOLS` in `tools.ts`, plugin
  6.0.0) and still refused by name: no lookup ties a thread to a project, so they could act on any
  thread of the team. Re-enabling needs a verified thread → project lookup.
  Their risk `toolbar-write`, reached by nothing, left the catalog in 5.0.0 (catalog 8).
- **The tree** (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):
  the root word is "team". The four `ACCOUNT_TOOLS` emit `account.*` slices naming no project:
  the team list and the project list touch `read-account`, in the root group `browse-team`
  ("Browse the team"); the docs search and the domain price touch `read-public`, in the root group
  `look-up` ("Look up"), which carries the rights of `read-account` so the missions that searched
  the docs (through "open" until now) keep it. Every project read touches `read-project`
  (`project[**].R`) in `watch`, which carries the rights of `read-account` too. Every other group
  and the fallback sit at `project`.
- **`list_teams` answers the account's team alone** (`team-list.ts`, P715 §2.6): Vercel's MCP
  server lists every team of the token's user whatever `teamId` it is sent. A team object is kept
  when its `id` is the credential's `team_id` (`{ teams, pagination }` or a bare list; the
  pagination is cut to the count kept); any other shape or non-JSON text is replaced by a note.
- Rewrapped tools forward their arguments whole, so undeclared arguments are denied in classify and
  again in execute; another spelling is another argument (`project_id`). `teamId` / `projectId` are
  rewritten, never forwarded as given.
- An unreadable env-var `target` (non-array, `prod`, `Production`) is refused, never classified on
  its readable part. `delete_env_var` always touches the three environments: Vercel removes the
  variable everywhere.
- Ids are re-read with the classifier's grammars and interpolated as they are, never escaped
  (`encodeURIComponent` leaves `..`;
  [ADR](../../decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md)).
- Metadata reads are redacted by allow-list: env-var values without `decrypt=true`, and project
  answers (they carry `env[]` values and deploy-hook URLs, which trigger deploys), the PATCH answer
  of `update_project_settings` included (`PROJECT_TOOLS`). Non-JSON text is
  replaced whole.

## Traps

- Vercel's MCP server changes its tools without notice (2026-11-20: `get_deployment_build_logs`
  "Tool not found", `get_project` wanting `idOrName`, every answer wrapped in `{ "result": … }`,
  which the project redaction replaced whole). The frozen list is not refreshed by CI: refreshing
  needs a team token (`tools/list` on `mcp.vercel.com`). A forwarded tool the server dropped fails
  with `UpstreamToolMissing` ("no longer exposes the tool"); a read an agent cannot work without
  goes to `rest-reads.ts`, never stays a forward.
- Vercel's MCP server rejects a token scoped to one project: every `tools/call` answers
  `401 {"error":"invalid_token"}` (plain curl reproduces it; a team-scoped token works), while the
  REST API accepts the same token. Before 4.2.2 every rewrapped tool of a "One project" account
  failed with that 401, and the host marked the account `expired`. A rewrapped tool added to
  project mode needs a REST equivalent in `rest-reads.ts`, never a forward.
- The shape of `protectionBypass` (secret as key, `{ scope: "automation-bypass", … }` as value) is
  read from Vercel's REST reference, not yet seen live on a project token (2026-12-10): if a
  protected preview is refused although the owner created the secret, check that answer first.
- `GET /v1/security/firewall/config/active` answers `404 {"error":{"code":"not_found","message":
"Config not found"}}` for a project whose firewall was never configured: `get_firewall_config`
  answers `active: null` (both modes); any other 404 is still an upstream failure.
- `deploy_to_vercel` is always classified `prod`: upstream declares no `target`, and deploys "the
  current project" from CLI context; whether it honours the pinned team and project is not verified.
- `get_access_to_vercel_url` mints a bypass token: a credential write, not a read.
- Deployment Protection (SSO / password) cannot be changed with an API token.
- `disconnect_git` (`DELETE /v9/projects/{id}/link`) is classified `project-settings.W`, like
  `update_project_settings`: no Git-triggered build afterwards. Vercel answers with the project
  object; the tool drops it and answers `{ ok: true, projectId }`. Relinking has no tool: the
  Vercel dashboard.
- `next build` fails with `The "path" argument must be of type string … Received an instance of URL`
  → Turbopack rewrites `new URL(…, import.meta.url)`; keep `catalogPathNextTo`.

## Outside the repo

- An API token, two alternatives on the connect form, the narrowest first and checked (ADR
  one-place-to-authorize-services-token-first, amendment 2026-11-14: a key per project keeps a
  leak or a mistake inside that project). **One project**: Scope = the team, then the project, plus
  its `project_id` (`prj_…`, Project Settings → General); checked by `GET /v9/projects/{id}` without
  `teamId`, account = the project name; 403/404 → "does not open the project". Then
  `GET /v5/user/tokens/current` for the expiry: Vercel denies it to a project token with
  **404 "Token not found."** (not 403), so a 404 there means expiry unknown, never a refusal; read
  it before the project and every project token fails at paste. Discovery then returns that
  project alone. **Team**: Scope = the team, All Projects, plus its `team_id`
  (`team_…`); checked by `GET /v5/user/tokens/current` (expiry) and `GET /v2/teams/{id}` (name):
  403 → "does not cover the whole team (it may be scoped to one project)", 404 → "no team with the
  ID".

## Debug

- `list_projects` answers `[redacted by Vaubaan]`, or `projectId` named by its name is refused, or
  `get_deployment_build_logs` fails "Tool … not found" → plugin older than 4.3.0: update it.
- `no longer exposes the tool '…'` → Vercel's MCP server dropped a rewrapped tool: refresh
  `upstream-tools.json` (team token, `tools/list`), or serve the read from the REST API.

- `deployment '…' does not belong to vercel project '…'` → pass the right `projectId`;
  `could not be verified` → another team, deleted, or a custom domain: use the deployment id or its
  `*.vercel.app` URL.
- `teamId is fixed by the account` / `scoped to the vercel project … infers its team` → omit
  `teamId`.
- `not the project this account is scoped to` → a project-mode account reaches its one project;
  use a team account for the other.
- `Vercel's MCP server does not accept a token scoped to one project` → by design in project mode:
  that tool needs a team account (Scope = the team, All Projects). `web_fetch_vercel_url` refused
  that way → plugin older than 4.7.0. Since 4.8.0 on a gateway of SDK 3.4, the same tools are
  refused `tool-unavailable` and missing from `tools/list` on such an account.
- `this preview is protected (Vercel Authentication) and the project has no "Protection Bypass for
Automation" secret` → the owner creates it at Vercel (Project Settings → Deployment Protection);
  nothing to change at the gateway.
- A rewrapped tool failing with `401 invalid_token` on a project account → plugin older than
  4.2.2: update it.
- `get_firewall_config` or `deploy_to_vercel` refused on a mission without `watch`, or without
  `vercel[prod].deploy` → by design: the mission holds no such line.
