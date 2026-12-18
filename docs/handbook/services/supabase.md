---
title: Supabase plugin
tracks:
  - plugins/supabase/src/
  - plugins/supabase/README.md
last_reviewed: 2026-12-16
---

# Supabase plugin — handbook

`@vaubaan/plugin-supabase`: Management API plus each project's data plane (auth, storage), one
resource per project, labelled by its owner; one resource per preview branch too, carrying the
service label `preview` (`paths.ts`, given at discovery, level `project`). No risk is qualified,
`preview` included (catalog rewritten for labels, as migration 0048 rewrote the missions): each
carries the vector it had on production, and a mission sets its trust levels per label it holds.
The writes once refused on prod (bulk rows, bulk storage, bulk users, branch delete and reset) are
plain risks now: keep production apart with a rule, or hold its label at Careful.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  ▸ List the mission's projects
└─ project  · sorted by rules on name (`*-staging`) or by hand; rule field: preview branch (given by the service)
      ▸ Read data and schema
      ▸ List or download storage objects
      ▸ Issue a signed URL
      ▸ List or read Edge Functions (metadata and body)
      ▸ List or read users
      ▸ Read the schemas Supabase manages, through SQL
      ▸ Bulk write on a table
      ▸ Upload or delete one object
      ▸ Bulk upload or delete of objects
      ▸ Create, modify or delete one user
      ▸ Bulk user manipulation
      ▸ Set a user's password, email, phone or app metadata
      ▸ Generate a magic link, recovery or invite
      ▸ Apply a migration (DDL)
      ▸ Change RLS (CREATE/ALTER/DROP POLICY)
      ▸ Enable or disable a Postgres extension
      ▸ Create, modify or delete a bucket
      ▸ Create, modify or delete the code of an Edge Function
      ▸ Deploy a new version of an Edge Function
      ▸ Create, modify or delete a function secret
      ▸ Create or modify Postgres roles
      ▸ Change the project storage configuration
      ▸ Configure a SAML / OIDC identity provider
      ▸ Configure a third-party auth provider (Firebase, Auth0, …)
      ▸ Change the project auth configuration
      ▸ Delete a preview branch
      ▸ Reset a preview branch
      ▸ Uncategorized Supabase write
```

<!-- resource-tree:end -->

## Start here

- [`src/classify.ts`](../../../plugins/supabase/src/classify.ts) — pure; readers shared with execute.
- [`src/migration-sql.ts`](../../../plugins/supabase/src/migration-sql.ts),
  [`src/query-sql.ts`](../../../plugins/supabase/src/query-sql.ts),
  [`src/sql-tokens.ts`](../../../plugins/supabase/src/sql-tokens.ts) — the SQL allow-list readers.
- [`src/execute.ts`](../../../plugins/supabase/src/execute.ts) and
  [`src/redact.ts`](../../../plugins/supabase/src/redact.ts) — requests, redaction.

## Invariants

- **One project resolution**: `execute` builds every URL from `resolveProjectRef` and never reads
  `args.project_ref`. The ref must be a host label (it becomes `https://{ref}.supabase.co`) and a
  mission resource. `project_ref` also takes a project's exact name (the resource's display name),
  answered as its ref: the name never reaches a slice or a URL. A name two mission projects share is
  refused (ask for the ref); a ref wins over a name that spells it.
- `list_projects` (6.3.0) answers the mission's projects of the account from the resources the
  gateway passes (`missionProjects`): ref, name, region, URL, and a preview branch's `branch_of` and
  `git_branch` (6.8.0 drops `environment`, the old environment model's word); no request reaches
  Supabase, and a project outside the mission is never named. Since 7.0.0 it emits one root leaf,
  `projects-list.R` (naming no project), priced by `supabase.list-projects`, and is refused when
  the mission holds none. Every project refusal (ambiguous, not a mission resource, shared name)
  also names them as `name (ref)`, ten at most, and points to `list_projects`.
- **The tree** (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):
  the root word is "account". Only `list_projects` reaches it: the root group `list-projects`
  holds `supabase.list-projects`, which carries the rights of `read-data` (it was the risk
  `list_projects` touched). `read-data` is narrowed to `supabase.project[**].**.R`, so the root
  card never offers "Read data and schema". Every other group and the fallback sit at `project`.
- Every argument landing in a path, query, host, header or plugin-written SQL is read by
  `readIdentifiers` / `tableSchemas`, refused when out of grammar, never escaped:
  `encodeURIComponent` leaves `..`, so `delete_function` with `..` would hit the project endpoint
  ([ADR](../../decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md)).
  `content_base64` is required because `String(undefined)` is valid base64.
- Cardinality markers are literal (`row[bulk]`, `object[one]`, `user[one]`): single-object and
  single-user writes emit the marker alone, the id never a slice segment (an id spelled `bulk` would
  read as the marker). An id with a character a slice cannot carry is validated, sent, and written
  `[*]`.
- `deploy_function` always touches deploy **and** body-write: a deployment replaces the code and its
  exposure (`verify_jwt`, entrypoint).
- **Reading a migration** (`readMigrationSql`): an allow-list, not a parser. It strips comments and
  literals, splits on `;`, and recognises a statement only by its leading keywords, nothing in it
  able to embed a command. **Anything else makes the whole migration unrecognised and emits all five
  write slices** (`DO`, `$$`, functions, triggers, views, CTEs, bare `SELECT`, `SET`, `COPY`,
  prefixed strings, a backslash in a string, a write to a managed schema such as `auth.users`).
- A line comment ends at `\n` **or** `\r`, as in PostgreSQL; waiting for `\n` alone would hide what
  follows a bare carriage return.
- A column type change is a bulk row write (it rewrites every row; `USING` can overwrite values).
- **Reading a query** (`readQuerySql`): `execute_sql` runs on the read-only endpoint (as do
  `list_tables`, `list_migrations`); the reader decides **by what the SQL names, never by the role's
  grants** (undocumented). A qualifier is folded to lower case (`"AUTH".users` is `auth`). Unread,
  so priced as a managed-schema read: anything the tokeniser refuses, a first keyword outside
  `SELECT` / `WITH` / `VALUES` / `TABLE` / `EXPLAIN` / `SHOW`, and **any function outside the inert
  list** (a function is how a query reads a relation it does not name: `query_to_xml`, `set_config`,
  `dblink`). The managed-schema list lives once, in `src/data-model.ts`.
- `read-managed-schemas` (macro-action `query`) asks first at Careful: reading identities and
  secrets is deliberate, a person approves it.
- **Preview branches** (ADR [connect-driver-and-resource-curation](../../decisions/connect-driver-and-resource-curation.md), amendment 2026-11-26):
  discovery lists `GET /projects/{ref}/branches` for every project, after the projects, under the
  same cap. A branch is a resource of its own (its `project_ref`), service label `preview` unless
  `persistent` (then the owner labels it), metadata `parent_project_ref`, `git_branch`,
  `pr_number`. The default branch (`is_default`, the project itself) is never a resource. A
  project whose branches cannot be listed (branching off, a token without Branching) adds none
  and fails nothing.
- **A branch is judged as itself**: `get_branch`, `delete_branch`, `reset_branch` and every other
  tool take the branch's own ref, so the call lands in the holding that reaches the branch, never
  the parent's. `list_branches` alone takes the parent. `branchParentOf` (classify) refuses the
  branch tools on a resource without a valid `parent_project_ref`; `delete_branch` and
  `reset_branch` then ask Supabase again (`confirmBranch`: listed under that parent, not default).
- `list_branches` is the plugin's `resourceRevealingTools`: after it, the host runs one discovery,
  so a branch opened since the last refresh is reachable seconds later.
- **Answers that carry secrets** (function secrets, auth config) are redacted by an **allow-list**
  of non-secret fields: any other field with a value, one added upstream tomorrow included, becomes
  `[redacted by Vaubaan]`; `null` / `''` stay so an agent sees whether a secret is set. The
  `service_role` key is never returned; `get_anon_key` strips it. `get_branch` redacts the
  branch's `db_pass` and `jwt_secret` the same way.

## Traps

- A recreated branch (closed and reopened pull request) has a **new ref**: the old resource goes
  stale, the new one is a new resource. Find it by `git_branch` (`list_branches`, `list_projects`).
- The branch `status` of `GET /projects/{ref}/branches` is deprecated upstream ("list action
  runs"); still answered as Supabase sends it. Whether `reset` replays the seed is not documented:
  check a branch's migrations after a reset.
- A mission reaches a new branch only by holding the label `preview` (or by naming it in an
  edit): a branch is never reached through its parent.

- A project's name is the discovered display name, `Organization / project`
  (`discoverSupabaseResources`), not Supabase's bare project name: `app` does not match `Acme / app`.
  Under a token refused the organizations (403) it is the bare project name, so a reconnect with a
  wider token renames the resources.
- `get_anon_key` stays priced as `supabase.read-data` (decided 2026-11-01): the anon key is public by
  design and opens only what RLS allows; a leaf of its own would price a public value as a secret.
- Known limits by construction: a recognised statement can evaluate an existing function
  (`DEFAULT f()`, `CHECK`); a named relation can be a view over `auth`. Creating either is itself a
  migration, priced on its own.
- Adding a built-in to the inert list is a one-line change in `query-sql.ts`, reviewed like the
  catalog. A new non-secret auth field shows redacted until added to the allow-list.

## Outside the repo

- A Management API **personal access token** (`sbp_…`), scoped (a "Legacy" token has full account
  access). The guide follows the "Generate token" screen (operator's screenshot, 2026-12-10): Name
  and Expires in (about 90 days rather than the 7 Supabase recommends, said in the step: the token
  stays encrypted here and each expiry stops the missions; the gateway cannot read the date back),
  Resource access › Project with the organization and the projects the missions will use,
  Permissions › Preset › Full access, then Review access before the token is generated. Full
  access sets every permission, so the connect page lists the ones the tools use folded, as what
  the preset covers (`preset`), never to tick. Each carries Supabase's own name, category and
  access words (personal-access-tokens guide, read 2026-12-10), in its order: Project (Project
  settings, Advisors), Database (Database, Migrations), Application services (API keys, API key
  secrets — the data plane reads the service role key —, Auth config, Edge Functions, Edge function
  secrets, Storage for `list_buckets`, Storage config), Infrastructure and delivery (Development
  branches, also read by discovery), Account and organization (Projects (account-wide), discovery's
  `GET /v1/projects`). Organizations is not listed: it only names the account. Nothing checks the
  permissions at paste (Supabase documents no endpoint that lists a token's): a missing one shows
  as Supabase's 403 at the first call that needs it.
- **The check at paste** lists `GET /v1/projects` (a 403 there, or no project with a ref, is a
  `CredentialRefusal` saying what to choose) and `GET /v1/organizations`, whose 403 a token limited
  to projects gets: the account is then named after its projects. A 401 on either is a rejected
  token. Not yet tried with a real token limited to projects
  ([ADR amendment 2026-12-02](../../decisions/one-place-to-authorize-services-token-first.md)).
- **The account's top level** (`CredentialCheck.top`, 6.8.0): `organization <name>` only when
  `GET /v1/organizations` lists exactly one, named; several, or a 403, name none (the account page
  then reads the kind of key).

## Debug

- A migration asks for all five write risks → one statement is off the allow-list; split it.
- `execute_sql` on an application table asks for `read-managed-schemas` → the query is unread.
- A preview branch refused `label-not-in-mission` → the mission does not hold the label
  `preview`, or the branch is not discovered yet: `list_branches` on its project.
