---
title: GitHub Projects plugin
tracks:
  - plugins/github-projects/src/
  - plugins/github-projects/README.md
last_reviewed: 2026-12-18
---

# GitHub Projects plugin — handbook

`@vaubaan/plugin-github-projects`: one GitHub Projects (v2) board of an organization — its
fields, views and items. One account is one project, opened by a fine-grained personal access
token over its organization. Separate from the GitHub plugin
([ADR](../../decisions/github-projects-is-its-own-plugin.md)). No risk is label-scoped. Rules common
to every plugin: [services README](README.md).

Written from GitHub's REST reference (docs.github.com, read 2026-11-16, not through Context7):
"REST API endpoints for Projects" (projects, fields, items, drafts, views), "Permissions required
for fine-grained personal access tokens" (organization permission "Projects"), "API versions".
Organization endpoints only, `/orgs/{org}/projectsV2/{project_number}/…`; no GraphQL.
**No call was made against GitHub**: the plugin has not met a real token yet (Traps).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/resource-types.ts` and `src/actions.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
project  · root, the account itself
│  ▸ Read the project, its fields, views and items
│  ▸ Add a draft to the project
│  ▸ Change an item's fields (status, iteration, dates…)
│  ▸ Remove an item from the project
│  ▸ Create a field or a view
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/github-projects/src/call.ts) — every grammar and
  `readProjectCall`, the one reader of `parts` and `execute`.
- [`src/parts.ts`](../../../plugins/github-projects/src/parts.ts) — the one part of a checked
  call.
- [`src/execute.ts`](../../../plugins/github-projects/src/execute.ts) — requests built field by
  field, list cursors, discovery.
- [`src/credential.ts`](../../../plugins/github-projects/src/credential.ts) — the token, a copy of
  the GitHub plugin's, adapted.

## Tool → action

`project` is `<org>/<number>`; absent, the account's root, the one project
(`rootResourceOf`, never "the only resource" of the list). Ids are positive integers,
as a JSON number or its digits. Every call is one part on the project.

| Tool                      | Request                          | Action        |
| ------------------------- | -------------------------------- | ------------- |
| `get_project`             | `GET …/{n}`                      | `read`        |
| `list_project_fields`     | `GET …/{n}/fields`               | `read`        |
| `get_project_field`       | `GET …/{n}/fields/{id}`          | `read`        |
| `list_project_items`      | `GET …/{n}/items`                | `read`        |
| `get_project_item`        | `GET …/{n}/items/{id}`           | `read`        |
| `list_project_view_items` | `GET …/{n}/views/{number}/items` | `read`        |
| `add_project_item`        | `POST …/{n}/drafts`              | `item-add`    |
| `add_project_draft`       | `POST …/{n}/drafts`              | `item-add`    |
| `update_project_item`     | `PATCH …/{n}/items/{id}`         | `item-write`  |
| `delete_project_item`     | `DELETE …/{n}/items/{id}`        | `item-delete` |
| `create_project_field`    | `POST …/{n}/fields`              | `board-shape` |
| `create_project_view`     | `POST …/{n}/views`               | `board-shape` |

Excluded (`excludedTools`): `list_projects` — it reads every project of the organization, outside
the account's one project.

## SDK 6: parts, use cases and default limits

The plugin is SDK 6 only ([porting guide](../plugin-sdk-6-porting.md)). The tree is one type, **`project`**, the root:
the account is one project, the item, field and view ids are things a call changes inside it,
never resources someone sorts. Each call is one part on the project
([`src/parts.ts`](../../../plugins/github-projects/src/parts.ts)), read by `readProjectCall`, the
reader `execute` sends from. The actions keep their 5.x ids; the catch-all
`github-projects.uncategorized-write` drops (migration 0083's frozen inputs). What changes for a right:
writing a card is `item-write` whatever its fields: SDK 5 could narrow a mission to one field
(`value[<Status id>]`), a right cannot.

**`add_project_item` adds a draft only** (risk model §2.1, "the source of a copy is read",
2026-12-23; P924, the owner's choice pending, drafts only by default). An existing issue or pull
request is a copy of a resource of a repository, and this plugin has no repository type: its
source cannot be judged. `readProjectCall` declines any call carrying `type`, `content_id`,
`owner`, `repo` or `number`, a title beside them or not, with one fixed sentence (`DRAFT_ONLY`)
that names nothing the call gave; `parts()` and `execute` both read it, so no
request is sent. A call with a `title` (and an optional `body`) adds a draft, as
`add_project_draft` does (`POST …/{n}/drafts`). The tool's schema and description say so: what
the agent sees changed (`title`, `body`; no content arguments); `src/actions.yaml` says "a
draft".

Use cases ([`src/demo.ts`](../../../plugins/github-projects/src/demo.ts), invented Nordwind
roadmap board), one agent on one board on a heavy working day, not an average one:

| Use case                                                          | Calls per run                                | Runs |
| ----------------------------------------------------------------- | -------------------------------------------- | ---- |
| Add a draft card for a new issue and set its status and iteration | list fields, add item (a draft), update item | 10   |
| Move the card of a pull request as it opens, then merges          | list items, get item, update item            | 20   |
| Read the current iteration's view for the stand-up                | get project, list view items                 | 2    |
| Write a draft card for a follow-up found while working            | add draft                                    | 5    |
| Remove a duplicate card from the board                            | get item, delete item                        | 2    |
| Add a field and a board view for a new kind of work               | create field, create view                    | 1    |

**The rule of the default limits** (common to lot 8, from the risk model
[§4.6](../../spec/gateway-risk-model.md#46-rows-templates-and-default-limits)): the busy day of
the use cases (calls with a part of the action), times ×2 in row 1, ×1.5 in row 2, ×1.25 in
row 3, ×1 in row 4, rounded up to the next number of 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25,
30, 40, 50, 60, 80, 100, … The templates then multiply it by ×1, ×3 and ×10 (Careful,
Trusting, Autonomous), so a low default stays livable. The rate ceilings are GitHub's speed,
unchanged.

| Action        | Row | Busy day | Headroom | Default limit |
| ------------- | --- | -------- | -------- | ------------- |
| `read`        | 1   | 56       | ×2       | 120 per day   |
| `item-add`    | 1   | 15       | ×2       | 30 per day    |
| `item-write`  | 1   | 30       | ×2       | 60 per day    |
| `item-delete` | 4   | 2        | ×1       | 2 per day     |
| `board-shape` | 1   | 2        | ×2       | 4 per day     |

`item-delete` is row 4 (a removed draft is gone with its text): no headroom, a duplicate sweep
of more than two cards asks for more. `board-shape` stays row 1 although nothing removes a field
through the API: creating one destroys nothing.

## Invariants

- **Adding, changing and removing a card are three actions** (`item-add`, `item-write`,
  `item-delete`): a removal is `item-delete` alone.
- **Removal is priced irreversible** (row 4, asks first or stays out): `DELETE` deletes a draft
  with its text and drops an issue's values on the board, and the split cannot tell which
  without a read.
- **Identifiers**: `project` by `projectRef` (organization `^[A-Za-z0-9][A-Za-z0-9-]{0,38}$`, a
  number without leading zero), then compared exactly with the mission's refs; item, field, view
  ids by `positiveId` (digits only, safe integer). Ids land in the path as digits, the organization through
  `encodeURIComponent`; `q`, `fields` and cursors go through `URLSearchParams`.
- **Requests are built field by field** from the checked call: an undeclared argument, or an
  extra key in a `fields` entry, is ignored, never sent.
- Lists answer `{ items, next, previous }`, the cursors read from GitHub's `Link` header.

## Traps

- **Not yet met a real token.** Three facts are the documentation's word only: that the
  Projects endpoints answer under `X-GitHub-Api-Version: 2026-03-10` (the GitHub plugin sends
  `2022-11-28`, supported until 2028-03-10); that item contents need Issues / Pull requests read
  on their repository; and the body of `create_project_field`, whose reference marks
  `issue_field_id`, `single_select_options` and `iteration_configuration` all required while its
  examples omit them, and writes option `name`/`description` as strings in the parameters and
  `{ raw, html }` in an example. The plugin follows the parameters (strings). The first real
  account settles all three.
- The project ref is compared exactly: discovery stores GitHub's spelling of the organization
  (`Acme/12`); an agent writing `acme/12` is refused, as a ref outside the mission.
- GitHub's API has no list or delete for views and fields: a created one is removed by hand.

## Outside the repo

- **Fine-grained token** only (`github_pat_…`; a classic `ghp_` is refused by the pattern).
  Resource owner: the organization. Repository access: All repositories, with Issues and Pull
  requests: Read. Organization permissions: Projects: Read and write. Checked at paste:
  `GET /user` (login, expiry header), then `GET /orgs/{org}/projectsV2/{n}` (404 →
  `CredentialRefusal`).
- **One project per account**: the form asks the organization and the project number (the end of
  `github.com/orgs/<org>/projects/<number>`). Another project is another account. The token
  itself opens every project of the organization: the gateway is what keeps a mission to one.
- The gateway cannot change or revoke the token: delete it on GitHub's token page.

## Debug

- 403 at paste or on every call → the token lacks Projects, or the organization requires an
  administrator to approve fine-grained tokens and has not approved this one.
- `project: 'acme/12' is not this account's project` → the account's project is listed under
  GitHub's spelling (`Acme/12`): call with it, or omit `project`.
- `project: this account's project is missing or ambiguous as last discovered` → discovery has
  listed no root project, or two: refresh the account's resources.
- An item read without its issue's title or body → the token lacks Issues / Pull requests read on
  that repository.
