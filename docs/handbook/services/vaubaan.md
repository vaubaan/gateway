---
title: Vaubaan plugin (the gateway's own management tools)
tracks:
  - plugins/vaubaan/src/
  - apps/gateway/src/server/vaubaan/
  - apps/gateway/src/server/compose/vaubaan.ts
  - apps/gateway/src/server/execution/upstream-stage.ts
  - apps/gateway/src/server/execution/retired-door.ts
  - apps/gateway/src/app/mcp/manage/route.ts
  - apps/gateway/src/server/execution/connect-guide.ts
  - apps/gateway/src/server/account-import/
  - apps/gateway/src/server/services/tool-titles.ts
last_reviewed: 2026-12-22
---

# Vaubaan plugin — handbook

`@vaubaan/plugin-vaubaan`: how an agent prepares missions for other agents. A person connects their
**Vaubaan account** (one click, a `host` account: no secret, theirs alone, never shared), issues a
mission on it — the account page offers the **platform management mission**, every macro-action at
Careful — and the agent calls the `vaubaan__*` tools on `/mcp` with that mission's key. Spec:
[vaubaan-gateway](../../spec/vaubaan-gateway.md) §4.1 bis, §6, §8. ADR:
[platform-management-is-a-plugin-on-the-execution-door](../../decisions/platform-management-is-a-plugin-on-the-execution-door.md).
Rules common to every plugin: [services README](README.md).

Seven tools came from the retired management door (`list_my_accounts`, `get_catalog`,
`list_my_missions`, `preview_mission` — `preview_policy` until labels —, `issue_mission`,
`rotate_mission_token`, `revoke_mission`), prefixed `vaubaan__`. Since labels (ADR
[each-label-carries-its-rights-a-mission-picks-labels](../../decisions/each-label-carries-its-rights-a-mission-picks-labels.md))
a draft is a name, an end and accounts each with the labels it picks (`labels` left out: all of
them); the answers show each account's labels, their resources and their rights, which no tool
writes. `get_catalog` answers in SDK 6 words: the plugin's `resource_types` from the root and its
`actions` (row and its reason from the facts, default limit, rate ceiling, the tools that may
carry each, `replaced_by`), with `granted_on` per action when an account is named, and the
`trust_levels`; `compose/vaubaan.ts` (`serviceCatalogOf`) builds them as plain data from the
registry's plugin, no risk id, qualifier or macro-action. `issued_via` names the issuing mission (`mission_id`, `mission_name`, `this_mission`). Two came later
(ADR amendment 2026-11-16): `rename_mission` and `edit_mission`, the person's own "Edit mission";
`preview_mission` with `mission_id` previews an edit, and `list_my_missions` with `mission_id` answers
the mission as a `draft` to edit. Two more (plugin 0.5.0; ADR
[plugins-activated-by-an-administrator-on-trial](../../decisions/plugins-activated-by-an-administrator-on-trial.md)):
`upload_plugin` hands over an archive, which stays pending, and `plugin_status` reads the plugins
of the instance — both refused `administrator-only` unless the person the mission acts for is an
administrator. They reach the install service through a third port, `plugins`
(`compose/vaubaan.ts` `vaubaanPluginsOf`: four closures; nothing that activates, refuses, rolls back
or removes a plugin), and live in `server/vaubaan/plugin-acts.ts`.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
gateway account  · root, the account itself
│  ▸ Read my accounts and the catalogs
│  ▸ Read my missions
│  ▸ Issue a mission in my name
│  ▸ Rename one of my missions
│  ▸ Change one of my missions
│  ▸ Replace the key of a mission this mission issued
│  ▸ Read the plugins of the instance
│  ▸ Upload a plugin to the instance
│  ▸ Stop one of my missions for good
│  ▸ Connect an account in my name
│  ▸ Uncategorized write
└─ account  · sorted by hand
   └─ mission
```

<!-- resource-tree:end -->

## Start here

- [`plugins/vaubaan/src/ports.ts`](../../../plugins/vaubaan/src/ports.ts) — what the plugin is
  given: nine acts, each `(caller, args) → answer`; `VaubaanCaller` is the calling mission and the
  person it acts for: the one active user of the Vaubaan account the call goes through.
- [`plugins/vaubaan/src/execute.ts`](../../../plugins/vaubaan/src/execute.ts) — the declared
  `execute` refuses every call; `createVaubaanExecute(ports)` is the one the host runs.
- [`apps/gateway/src/server/compose/vaubaan.ts`](../../../apps/gateway/src/server/compose/vaubaan.ts)
  — the ports built as frozen objects of closures over ten mission-service methods and the
  catalogs; `hostExecutes` handed to the execution door.
- [`apps/gateway/src/server/vaubaan/acts.ts`](../../../apps/gateway/src/server/vaubaan/acts.ts) —
  the acts and the self rule; `refusals.ts` their codes and sentences (`VAUBAAN_REFUSAL_CODES`);
  `inputs.ts` the zod schemas; `views.ts` the snake_case answers.
- [`execution/upstream-stage.ts`](../../../apps/gateway/src/server/execution/upstream-stage.ts)
  `forward` — runs a host-composed `execute` in place of the plugin's, the caller added.

## Invariants

- **The plugin knows neither the mission nor the budget.** The door decides the call like any
  other (key, accepted risks, budget, gates, audit) before an act runs; the act then works in the
  name of the **person of its Vaubaan account** (its one active user, read at each call, never the
  mission's creator), within their current authority; with no active user on that account the
  call is refused `account-unavailable`. The SDK contract is untouched
  but for the `host` credential kind; the caller exists only in the host's context type.
- **The hard deny is the dependency list**: the host module holds two ports (ten mission-service
  methods — `edit` with its reads `editView` and `previewEdit`, but not `restore`, `duplicate`,
  `verifyToken`, nor anything of the accounts' labels and rights — and the catalogs as data) and a
  logger. `server/vaubaan/hard-deny.test.ts` (types, imports) and
  `tests/integration/vaubaan/hard-deny.test.ts` (object graph of the real root) hold it.
- **The self rule, at every call, whatever the stored selection says** (like `isSelfResource`):
  a draft naming a Vaubaan account, by id or by service, is refused before any preview
  (`vaubaan-account-not-allowed`), at issuance and at an edit; the calling mission is never renamed,
  edited, rotated nor revoked through its own key (`self-not-allowed`), nor is its edit previewed. Every key of the mission acts alike: a key is a name, not a
  person.
- `rename_mission`, `edit_mission`, `rotate_mission_token` and `revoke_mission` reach only the
  missions the calling mission issued (`missions.issued_by_mission_id`, compared in `acts.ts`
  before any write: `mission-not-issued-here`); `MissionService.rotate` checks it again
  (`not-issued-by-mission`). A sibling platform mission of the same user is refused like the
  user's own. `revoke_mission` stops the named mission alone: a mission it issued carries no
  Vaubaan account, so it issued none in turn.
- **A rename is an edit of the name alone**: the act reads `editView` (the draft and its revision)
  and sends `MissionService.edit` that draft with the new name. Rename and edit both pass
  `issuedBy`: the version they leave is authored `{ kind: 'mission' }` (History "by <mission>"),
  the `mission-changed` entry carries `via_mission_id`. The edit is applied from the revision read
  in the same call, so the agent sends no revision; a write racing it is
  `mission-changed-meanwhile`. Labels are named by name in a draft: a label kept keeps its
  counters, a label added starts at zero.
- The mission it issues names the calling one (`issued_by_mission_id`), and the admin entry of every
  act stores it in `audit.mission_id` (`via_mission_id`): the act is also in the calling mission's
  activity, beside the call entry.
- `tool-schemas.json` (what an agent reads in `tools/list`) is generated from the host's zod schemas
  by `npm run vaubaan:schemas` in `apps/gateway`; `acts.test.ts` fails until it matches.
- A `host` account carries no resource (`discoverResources` answers `[]`): every call lands in its
  built-in `*account` label, the one a mission on it picks.
- A label a user adds on it holds the plugin's one type, `account`, which decides every action,
  root's included (`levelScopeOfActions`, `actions-catalog.ts`): the engine reads a part on the
  label holding its resource, so the Labels page, the mission editor (`offers_nothing`) and the
  mission page read that same scope. Any plugin of the root type alone works this way.
- **A host account has one user, its person**: it takes no other user and nothing to reconnect
  (`userActRefusal` → `account-personal`); when its person is deactivated the derived rule stops
  its missions, and it is never listed among the accounts without user. Connecting again hands back the person's active account: one per person.
- **One Vaubaan account per person is held by the store**, not by the connect alone: the partial
  trigger `account_users_host_one_person` (migration 0070) on the users of the accounts not
  revoked whose `metadata.credential_kind` is `host`. Whatever path writes one,
  a second is refused (`HostAccountTakenError`); `connectHost` reads that refusal as "already
  connected" and hands back the account that won, so two connects at once answer the same
  account and only one `account-created` entry is written. The scope is per person, never one
  per gateway; a revoked account frees the slot.
- The plugin is enabled and disabled like any plugin (`plugins.enabled`); a pin declaring a `host`
  account is refused at boot, and the bundle script skips the plugin (`vaubaan.bundleable: false`).
- The host's `vaubaan__how_to_connect_account` and `vaubaan__request` are answered by
  exact name before the registry (`hostTools` of the door); `checkHostToolNames` stops the boot on
  a plugin tool of the same name.

## Connecting an account from an agent

ADR [agent-connects-an-account-by-its-key](../../decisions/agent-connects-an-account-by-its-key.md),
spec §4.1 quater. Two pieces, neither in the plugin:

- `vaubaan__how_to_connect_account` (`server/execution/connect-guide.ts`) is a host tool, listed
  only to a mission holding a Vaubaan account that is not lost. `{ service }` alone, strict: any
  other argument is refused with a fixed sentence that names nothing of it. It answers the route,
  the fields (with a suggested `.env` variable, `<SERVICE>_<FIELD>`) and a command: `set -a; . ./.env`,
  `jq -n --arg …` building the body, piped to `curl` with `Bearer $VAUBAAN_MISSION_TOKEN`. The
  door audits the call like every host tool: one `call` entry, the arguments' fingerprint only.
- `POST /api/accounts/import` (`server/account-import/`, built after the execution module) admits
  with the door's own `MissionAdmission`, so the 401 reasons and the per-mission rate limit are
  `/mcp`'s. Then: mission active, the Vaubaan account held and an active user on it (the person it acts for, else `account-unavailable`), a registered
  `api-key` service. Then it runs its own `CallPipeline` on the execution door's stages, as the
  git door does: the call `vaubaan.account-import` (`ACCOUNT_IMPORT_CALL`, no `__`, so no door can
  call it as a tool), its resource stage the mission's Vaubaan account, its risk stage the one part
  `vaubaan.account-connect` on the account's root (`partsOfAccountImport`), judged on parts
  (`evaluatePartsForHoldings`) in the mission's labels of its Vaubaan account; budget, gate, requests and audit are the door's. Its
  upstream calls `AccountService.start` with `viaMissionId`, which lands as `via_mission_id` in the
  `account-created` entry; the form's rate limit and ceilings apply.
- The key never enters the `CallRequest`: its arguments are `service`, `name` and `alternative`,
  which the fingerprint, the audit entry and an approval request hold. The upstream stage reads
  the key from a `WeakMap` keyed by the call object, filled by the handler just before
  `pipeline.execute`. An approval binds to those arguments: the same `curl` after a grant
  connects, whatever key it carries.
- A key the service refuses fails after the decision: the entry stays `allowed` with an
  `upstream_error`, the credit and the approval are spent, and the route answers the connect's
  own `credential-rejected`.
- The approval screen titles the call "Connect an account in my name" from `HOST_CALL_TITLES` in
  `server/services/tool-titles.ts`: a plugin's `toolTitles` may only name its own tools.
- A service not yet installed on the instance is refused (`service-unknown`): its plugin is
  installed when someone first connects it in the interface, never from this route.
- People read the capability as a permission: the Reference and the plugin page draw it from the
  catalog; the documentation says what it does (`missions/platform-management.mdx`). Only the
  `curl` recipe stays with the tool.

## The catalog, row by row

Ten risks and the fallback, one per act a person tells apart; no service label (the gateway has
none). Rows are read from the five facts by the decision tree
([gateway-risk-model](../../spec/gateway-risk-model.md) §4):

| Risk                         | Facts that decide                               | Row | Why                                                                                             |
| ---------------------------- | ----------------------------------------------- | --- | ----------------------------------------------------------------------------------------------- |
| `vaubaan.read-setup`         | reversible, metadata, internal                  | 1   | names, ids and permissions; no key or account secret ever leaves                                |
| `vaubaan.read-missions`      | reversible, metadata, internal                  | 1   | a key is shown by its masked prefix only                                                        |
| `vaubaan.mission-issue`      | reversible, **`data: secret`**                  | 2   | the answer carries a new mission key, which the agent can hand on; revoked in one click         |
| `vaubaan.mission-rename`     | reversible, metadata, internal                  | 1   | a name only; nothing the agent may do moves                                                     |
| `vaubaan.mission-edit`       | reversible, **`blast: account`**, team          | 2   | one edit may give a mission every label the person may pick; edited back or restored in one act |
| `vaubaan.mission-key-rotate` | reversible, **`data: secret`**                  | 2   | the answer carries the new key and cuts off whoever held the old one                            |
| `vaubaan.mission-revoke`     | **`reversibility: costly`**, `visibility: team` | 3   | cannot be undone; the work resumes only on a new mission whose key a person hands over          |
| `vaubaan.plugin-read`        | reversible, metadata, internal                  | 1   | ids, versions and states of the plugins; only for a mission an administrator created            |
| `vaubaan.plugin-upload`      | reversible, metadata, team                      | 1   | an inert archive an administrator must activate; refused and deleted in one click               |
| `vaubaan.account-connect`    | reversible, **`data: secret`**                  | 2   | the gateway then holds a long-lived key acting as the person; removed in one click              |

Macro-actions: **Read my setup** (both reads; preview is a read of the accounts and labels, of a mission
too with `mission_id`), **Prepare missions** (issue, rename, edit), **Rotate a key**, **Stop
missions** (revoke), **Install plugins** (read, upload), **Connect accounts** (connect, reached only by the import route). Rotate is
apart from Prepare because it cuts off an agent holding the old key. `account-connect` is not row
3 although the key acts as the person at the service: the account reaches nothing until the
person puts it in a mission, and removing it costs one click.
At Careful the reads, a rename and an upload run freely and every other write asks the person first; at
Trusting issuing, editing, rotating and connecting run freely and stopping still asks.
`tests/unit/plugin.test.ts` of the plugin pins these gates.

## Refusals of the tools

A "no" of an act is a tool error (`isError: true`, `structuredContent.error`), so the model can
correct itself; a "no" of the door (risk not accepted, budget, approval) is the door's structured
refusal, as for any service. `acts.test.ts` holds this table to `VAUBAAN_REFUSAL_CODES`, both ways:

| `error.code`                  | When                                                                                                                                  | Extra fields                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `invalid-arguments`           | the arguments do not match the tool's input schema                                                                                    | `issues`                                        |
| `draft-refused`               | `issue_mission` or `edit_mission` on a draft the preview does not accept                                                              | `issues`, `preview` (issue) or `changes` (edit) |
| `vaubaan-account-not-allowed` | `issue_mission` or `edit_mission` on a draft that names a Vaubaan account                                                             | `account_ids`                                   |
| `self-not-allowed`            | any tool naming the calling mission but `list_my_missions`                                                                            | `mission_id`                                    |
| `mission-not-found`           | no such mission the person reaches (they are not a user of every account it holds)                                                    | `mission_id`                                    |
| `mission-revoked`             | rotate, rename or edit on a revoked mission                                                                                           | `mission_id`, `state`                           |
| `mission-not-issued-here`     | `rename_mission`, `edit_mission`, `rotate_mission_token` or `revoke_mission` on a mission the calling mission did not issue           | `mission_id`                                    |
| `mission-changed-meanwhile`   | `rename_mission` or `edit_mission` raced another write of the mission; nothing was changed                                            | `mission_id`                                    |
| `unknown-service`             | `get_catalog` on a service the instance does not ship                                                                                 | `services`                                      |
| `unknown-account`             | `get_catalog` with a `account_id` the user holds nothing on                                                                           | `account_id`                                    |
| `instance-limit-reached`      | `issue_mission`, or a new end reviving an ended mission, at `limits.active_missions`                                                  | `count`, `ceiling`                              |
| `administrator-only`          | `upload_plugin`, `plugin_status`: the person the mission acts for is not an administrator of the instance                             | —                                               |
| `plugin-refused`              | `upload_plugin`: the archive is not one this gateway reads, built for another SDK, unsigned and not allowed, or of an id of the image | `reason`: the upload's problem code             |
| `internal-error`              | a port threw (logged `vaubaan tool failed`); the message never carries details                                                        |                                                 |

## Traps

- The answers of `issue_mission` and `rotate_mission_token` carry a key shown once: arguments and
  answers are never logged, and the audit stores neither (`vaubaan-plugin.test.ts` searches both).
- There is no output schema any more: the SDK's tool declaration has none, and the door does not
  validate `structuredContent`. The TypeScript answers of `acts.ts` are the contract.
- The mutation budget of the former door is gone: the calling mission's own quota on
  each risk is the limit.
- `/mcp/manage` answers 404 with a JSON hint (`retired-door.ts`), needing no root; an MCP client
  configured for it says so to its person.
- `account-connect` runs only where the Vaubaan account's label grants it: the route refuses
  `action-not-granted` until a user of the account opens it on that label (no default grant).
- The import route never echoes its body (it holds the key): a body its schema refuses answers the
  paths and messages of the issues only. `account-import.test.ts` searches the answers, the logs and
  the database for the key.

## Procedures

- A new tool: an act in `acts.ts`, its schema in `inputs.ts`, its port in `index.ts` and
  `VAUBAAN_PORT_NAMES`, its name in `identity.ts`, its description and title in `tools.ts`, its
  slice in `classify.ts` (a new verb leaf in `data-model.ts`), a risk or an entry in
  `risk-catalog.yaml` (bump `catalog_version`), then `npm run vaubaan:schemas`. A new need of the
  mission service changes `ports.ts` first, then `compose/vaubaan.ts`.

## Migration 0040: duplicates of an earlier build

An instance that stored two Vaubaan accounts for one person (two connects at once, before the
index) is resolved at the upgrade, before the index is created: per person, the oldest `active`
account is kept (else the oldest), and every other one is revoked as a disconnect revokes it.
Missions are **not moved** to the kept account: the revoked account's part of each is lost, as
after any disconnect (its card says so, calls through it are refused `label-not-in-mission`), and a
platform management mission that held only that account serves nothing until a user who reaches it edits it
onto the kept account or issues a new one. Each revocation is one `account-revoked` audit entry by
the actor `migration` ("A gateway upgrade", `MIGRATION_ACTOR_ID`), whose `after` names
`kept_account_id` and the `mission_ids` that held the revoked account; a user reads it in the
account's activity. To find them: Activity, actor "A gateway upgrade".

## Migration from the management door

- Migration `0035_platform_management_plugin.sql` copies the name of the client that issued each
  delegated mission into `missions.issued_via_client_name` (history, shown as "prepared by <app>"),
  clears `missions.delegation_id`, drops the OAuth tables and empties `delegations` (kept, empty: a
  foreign key of `missions` names it). Every mission and its key keep working.
- Audit entries written by the door keep `delegated_client_id`; their `oauth-client` and
  `delegation` objects have no label any more.
- The `oauth.*` keys and their `VAUBAAN_OAUTH_*` variables are refused at boot (exit 78, naming
  each one).
- For the person: Accounts → Connect a service → Vaubaan → Connect, then "Create the platform
  management mission" on the account page; give its key to the agent in place of the OAuth consent.
