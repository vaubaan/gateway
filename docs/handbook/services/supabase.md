---
title: Supabase plugin
tracks:
  - plugins/supabase/src/
  - plugins/supabase/README.md
last_reviewed: 2026-12-23
---

# Supabase plugin — handbook

`@vaubaan/plugin-supabase`: Management API plus each project's data plane (auth, storage), one
resource per project, labelled by its owner; one resource per preview branch too, a project
whose `type` field is `preview` (given at discovery). No action depends on the label: each
carries the facts it had on production, and a mission grants its rights per label it holds. The
writes once refused on prod (bulk rows, bulk storage, branch delete and reset) are plain actions:
keep production apart with a rule, or ask first on its label.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/resource-types.ts` and `src/actions.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
account  · root, the account itself
│  ▸ List the mission's projects
└─ project  · sorted by rules on name (`*-staging`) or by hand; rule field: branch type
      ▸ Read data and schema
      ▸ Read the schemas Supabase manages, through SQL
      ▸ Bulk write on a table
      ▸ Apply a migration (DDL)
      ▸ Change RLS (CREATE/ALTER/DROP POLICY)
      ▸ Create or modify Postgres roles
      ▸ Enable or disable a Postgres extension
      ▸ Delete a preview branch
      ▸ Reset a preview branch
      ▸ List or download storage objects
      ▸ Upload or delete one object
      ▸ Bulk upload or delete of objects
      ▸ Issue a signed URL
      ▸ Create, modify or delete a bucket
      ▸ Change the project storage configuration
      ▸ List or read users
      ▸ Create, modify or delete one user
      ▸ Set a user's password, email, phone or app metadata
      ▸ Generate a magic link, recovery or invite
      ▸ Configure a SAML / OIDC identity provider
      ▸ Configure a third-party auth provider (Firebase, Auth0, …)
      ▸ Change the project auth configuration
      ▸ List or read Edge Functions (metadata and body)
      ▸ Create, modify or delete the code of an Edge Function
      ▸ Deploy a new version of an Edge Function
      ▸ Create, modify or delete a function secret
```

<!-- resource-tree:end -->

## Start here

- [`src/call.ts`](../../../plugins/supabase/src/call.ts) — pure; `readSupabaseCall`, the one
  reading of a call `parts` and `execute` share, and its conventions (cardinality markers,
  project resolution, read-only `execute_sql`, fail-closed migrations).
- [`src/migration-sql.ts`](../../../plugins/supabase/src/migration-sql.ts),
  [`src/query-sql.ts`](../../../plugins/supabase/src/query-sql.ts),
  [`src/sql-tokens.ts`](../../../plugins/supabase/src/sql-tokens.ts) — the SQL allow-list readers;
  [`src/sql-slices.ts`](../../../plugins/supabase/src/sql-slices.ts) turns a reading into the slices
  of `apply_migration` and `write_sql`.
- [`src/execute.ts`](../../../plugins/supabase/src/execute.ts) and
  [`src/redact.ts`](../../../plugins/supabase/src/redact.ts) — requests, redaction.
- [`src/parts.ts`](../../../plugins/supabase/src/parts.ts) — SDK 6: the parts of a call, from the
  slices of `readSupabaseCall` (`call.ts`); [`src/actions.yaml`](../../../plugins/supabase/src/actions.yaml)
  and [`src/resource-types.ts`](../../../plugins/supabase/src/resource-types.ts) declare what they
  name.

## Invariants

- **One project resolution**: `execute` builds every URL from `resolveProjectRef` and never reads
  `args.project_ref`. The ref must be a host label (it becomes `https://{ref}.supabase.co`) and a
  mission resource. `project_ref` also takes a project's exact name (the resource's display name),
  answered as its ref: the name never reaches a slice or a URL. A name resolves among the projects
  the mission reaches first (`resourceByName`, `PartsAccount.reached`, 8.2.0, P923): a project
  outside the mission under the same name changes nothing for a mission project, and a name no mission project bears is refused to the agent as a ref no project bears (`unknownResource`, the gateway answers `label-not-in-mission`), whatever the account holds; when exactly one project outside the mission bears it, the split lands on that project, which the gateway refuses the same, and only the "reach this resource" request the person answers names it. A value that is no ref but printable text of at most 256 characters (`givenName`) is declined as a ref no project bears; only other values are malformed. A name several mission projects share is
  declined naming their refs; the agent calls again by ref. A ref wins over a name that spells it.
- `list_projects` (6.3.0) answers the mission's projects of the account from the resources the
  gateway passes (`missionProjects`): ref, name, region, URL, and a preview branch's `branch_of` and
  `git_branch` (6.8.0 drops `environment`, the old environment model's word); no request reaches
  Supabase, and a project outside the mission is never named. Since 7.0.0 it emits one root leaf,
  `projects-list.R` (naming no project), priced by `supabase.list-projects`, and is refused when
  the mission holds none. A project refusal (unknown name, malformed value) names no project and
  counts none, and points to `list_projects`; a name mission projects share names those alone.
- **The tree** (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):
  the root word is "account". Only `list_projects` reaches it: the root group `list-projects`
  holds `supabase.list-projects`, which carries the rights of `read-data` (it was the risk
  `list_projects` touched). `read-data` is narrowed to `supabase.project[**].**.R`, so the root
  card never offers "Read data and schema". Every other group and the fallback sit at `project`.
- **SDK 6: the account root, then projects with the field `type`.** Discovery lists the root
  first (ref `account`: a token reaches every organization of its person, no service id names it),
  then each project and preview branch with `parent: account` and the rule field `type` (`preview`
  for a branch that lives with one pull request, `main` otherwise, a persistent branch included).
  The default rules put them in `preview` and `main`, with no rights. `list_projects` is the one
  part on the root; it is declined when discovery listed no root. The 200-project cap counts
  projects, the root comes on top.
- **A call names its project** (SDK 6): `project_ref` (ref or exact name) is required and never
  deduced, even when one project alone is known. A refusal names and counts no project and sends
  to `supabase__list_projects`. `preview` is the project type's `type` field, with its default
  rules; discovery writes no `env`.
- **SDK 6 ids have one dot**: the 5.x `supabase.storage.*`, `supabase.auth.*` and
  `supabase.functions.*` become `supabase.storage-*`, `supabase.auth-*`, `supabase.functions-*`
  (porting table). `supabase.row-write-one` (deprecated) and `supabase.auth.bulk-user-write` (no
  tool emits `user[bulk]`) drop with the fallback (`tombe`): their rights granted nothing. Every read
  also touches `read-data`, as the 5.x pattern `project[**].**.R` did; the sdk6 test pins every
  sample's parts (`pinned-parts.ts`, taken from the 5.x classifier before its removal), on the
  project the call names (a reset's part on its parent
  is the one part 5.x did not price, below).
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
- `POST /functions/deploy` takes **multipart/form-data** only (a `metadata` field, the JSON of
  `entrypoint_path` / `import_map_path` / `verify_jwt`, then one `file` part per file): a JSON body
  answers 400 "Invalid multipart boundary". Up to 8.2.0 the plugin sent JSON and no deployment ever
  went through (fwd.timeslots, 2026-12-31). Since 8.2.2 the answer adds `sent_files` (name,
  UTF-8 size, SHA-256 of each file as sent): what Supabase's `source_sha256` covers is not
  documented, so the agent checks against `sent_files`. Observed 2026-12-31 (fwd.timeslots, studio
  v11, one file, bytes verified equal): `source_sha256` was not the SHA-256 of the file's raw
  bytes, so it never confirms a copy.
- `create_deploy_link` (8.3.0) is the plugin's one `objectUpload` (the SDK allows one per plugin):
  a Storage upload link would need that rule widened first. One file per link, deployed as the
  entrypoint; `putSupabaseDeploy` writes the multipart head and tail around the streamed body, so
  the `Content-Length` it sends is head + announced size + tail. Bound: 20 MiB, the plugin's own
  (Supabase's limit not checked). Audited as `supabase__deploy_upload`.
- `GET /functions/{slug}/body` serves the deployed bundle as a binary file by default. Since 8.4.0
  `get_function_body` sends `Accept: multipart/form-data`, as the CLI's
  `supabase functions download --use-api` does, and Supabase unbundles server-side.
  `function-sources.ts` reads the answer the way the CLI's `download.ts` does: a `metadata` field
  (`deno2_entrypoint_path`, else `entrypoint_path`), then one part per file, its path from
  `Supabase-Path`, else the `Content-Disposition` `filename*` / `filename`. The parts are split on
  bytes, never decoded, so a file's SHA-256 is of its exact bytes. Observed 2027-01-01 (P1070, a
  throwaway two-file function on vaubaan-website, deployed with `deploy_function`'s code, then
  deleted): the metadata holds `deno2_entrypoint_path: "source/index.ts"`, each file comes as
  `filename="source/<path>"` with no `Supabase-Path`, so a file sent as `lib/util.ts` reads back
  as `source/lib/util.ts`; each file's size and SHA-256 equalled the bytes sent (`sent_files`),
  non-ASCII content included. `source_sha256` matched neither file. A failed multipart read
  (any status but 401, 403, 404, 429) or a non-multipart 200 falls back to the bundle's size,
  SHA-256 and media type, with the reason; the agent never gets a file's content.
- **Reading a migration** (`readMigrationSql`): an allow-list, not a parser. It strips comments and
  literals, splits on `;`, and recognises a statement only by its leading keywords, nothing in it
  able to embed a command. **Anything else makes the whole migration unrecognised and emits all five
  write slices** (`DO`, `$$`, functions, triggers, views, CTEs, bare `SELECT`, `SET`, `COPY`,
  prefixed strings, a backslash in a string, a write to a managed schema such as `auth.users`).
- A line comment ends at `\n` **or** `\r`, as in PostgreSQL; waiting for `\n` alone would hide what
  follows a bare carriage return.
- A column type change is a bulk row write (it rewrites every row; `USING` can overwrite values).
- **`write_sql`** reads its SQL with the same reader
  ([ADR](../../decisions/free-sql-writes-read-by-the-migration-reader.md)) and posts it to the
  writable `POST /v1/projects/{ref}/database/query`, so no version lands in
  `supabase_migrations.schema_migrations`. The one difference with a migration: SQL made only of
  INSERT, UPDATE, DELETE, TRUNCATE (bare `BEGIN` / `COMMIT` allowed) emits no schema write, so it
  needs `bulk-row-write` alone (`rowsOnly` in `readMigrationSql`). Even a one-row UPDATE counts as
  a bulk write: the reader cannot bound a `WHERE`. Unrecognised SQL is all five, schema write
  included. The token permission is Database at Read and write.
- **Reading a query** (`readQuerySql`): `execute_sql` runs on the read-only endpoint (as do
  `list_tables`, `list_migrations`); the reader decides **by what the SQL names, never by the role's
  grants** (undocumented). A qualifier is folded to lower case (`"AUTH".users` is `auth`). Unread,
  so priced as a managed-schema read: anything the tokeniser refuses, a first keyword outside
  `SELECT` / `WITH` / `VALUES` / `TABLE` / `EXPLAIN` / `SHOW`, and **any function outside the inert
  list** (a function is how a query reads a relation it does not name: `query_to_xml`, `set_config`,
  `dblink`). The managed-schema list lives once, in `src/managed-schemas.ts`.
- `read-managed-schemas` is an action of its own, never implied by `read-data`: reading
  identities and secrets is granted deliberately.
- **Preview branches** (ADR [connect-driver-and-resource-curation](../../decisions/connect-driver-and-resource-curation.md), amendment 2026-11-26):
  discovery lists `GET /projects/{ref}/branches` for every project, after the projects, under the
  same cap (a list cut at it is returned `truncated`). A branch is a resource of its own (its
  `project_ref`), `type` field `preview` unless `persistent` (then `main`), metadata `parent_project_ref`, `git_branch`,
  `pr_number`. The default branch (`is_default`, the project itself) is never a resource. A
  project whose branches cannot be listed (branching off, a token without Branching) adds none
  and fails nothing.
- **A branch is judged as itself**: `get_branch`, `delete_branch`, `reset_branch` and every other
  tool take the branch's own ref, so the call lands in the holding that reaches the branch, never
  the parent's. `list_branches` alone takes the parent. `branchParentOf` (`call.ts`) refuses the
  branch tools on a resource without a valid `parent_project_ref`; `delete_branch` and
  `reset_branch` then ask Supabase again (`confirmBranch`: listed under that parent, not default).
  That refusal is `unknownResource('project', <ref>)`, a project of the mission included: the
  agent reads `label-not-in-mission` as for a ref no project bears, approximate but no oracle
  (P852, 2026-12-23).
- **A reset reads its source** (risk model §2.1, "the source of a copy is read", 2026-12-23):
  `reset_branch` rebuilds the branch from the parent project's migrations and seed, so its parts are
  `branch-reset` on the branch and `read-data` (the read of a project's schema and migrations, as
  `list_tables`/`list_migrations`) on the parent discovery recorded in `parent_project_ref`. A
  mission holding the branch but not the parent is refused `label-not-in-mission`; a parent no
  project of the account carries is declined `unknownResource('project', <parent ref>)` (answered
  the same way, P852); a branch with no valid parent is no branch (the unknown project above).
  The parent is never left to Supabase at the time of the call. `delete_branch` copies nothing and
  keeps its one part.
- `list_branches` is the plugin's `resourceRevealingTools`: after it, the host runs one discovery,
  so a branch opened since the last refresh is reachable seconds later.
- **Answers that carry secrets** (function secrets, auth config) are redacted by an **allow-list**
  of non-secret fields: any other field with a value, one added upstream tomorrow included, becomes
  `[redacted by Vaubaan]`; `null` / `''` stay so an agent sees whether a secret is set. The
  `service_role` key is never returned; `get_anon_key` strips it. `get_branch` redacts the
  branch's `db_pass` and `jwt_secret` the same way.

## Use cases and default limits

The test kit replays the use cases of [`src/demo.ts`](../../../plugins/supabase/src/demo.ts) on an invented account with a production project, a staging project and one preview branch of a pull request
and counts the calls of a busy working day per action (`tests/unit/sdk6.test.ts`): a heavy day,
not an average one, and every action reached by at least one use case. Each default limit is that
day times the headroom of the action's row (risk model §4.6: about twice the day for a harmless
read, tight for an act that cannot be repaired), rounded up to the next number of 1, 2, 3, 4, 5, 6,
8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100…: ×2 in row 1 (harmless), ×1.5 in row 2 (worth a
look), ×1.25 in row 3 (repairable at a price), ×1 in row 4 (cannot be repaired). The templates then
multiply it by 1, 3 or 10 (Careful, Trusting, Autonomous), so a low default stays workable. The
rate ceilings are the 5.x rate limits, unchanged: they protect the service's API, never a user's
right.

Use cases (runs per busy day): find the projects, read the tables and query the rows behind a support ticket (15), read the auth users and sessions of the app (6), correct the rows a support ticket points at, without a migration (3), apply a migration on staging, then on the preview branch of its pull request (4), backfill a column and add its row-level security policy in one migration (2), grant a role and enable an extension on a new project (1), check the preview branch of a pull request, reset it, or delete it once merged (3), list, upload, share and remove files of the uploads bucket (8), create a bucket, change its settings and the storage limits, drop an old bucket (1), send a magic link, fix an email, or create and remove a test user (3), change the auth settings, an SSO provider and a third-party auth (1), read, edit and deploy an edge function, and set its secret (4), create a new edge function with its secret, or retire an old one (1), read the project settings and its anon key for the app (1).

| Action                                                                                         | Row | Busy day | Default limit |
| ---------------------------------------------------------------------------------------------- | --- | -------- | ------------- |
| Read data and schema (`supabase.read-data`)                                                    | 1   | 145      | 300 per day   |
| List the mission's projects (`supabase.list-projects`)                                         | 1   | 15       | 30 per day    |
| Read the schemas Supabase manages, through SQL (`supabase.read-managed-schemas`)               | 2   | 6        | 10 per day    |
| Bulk write on a table (`supabase.bulk-row-write`)                                              | 3   | 5        | 8 per day     |
| Apply a migration (DDL) (`supabase.migration-write`)                                           | 3   | 12       | 15 per day    |
| Change RLS (CREATE/ALTER/DROP POLICY) (`supabase.policy-write`)                                | 3   | 2        | 3 per day     |
| Create or modify Postgres roles (`supabase.db-role-write`)                                     | 2   | 1        | 2 per day     |
| Enable or disable a Postgres extension (`supabase.extension-write`)                            | 2   | 1        | 2 per day     |
| Delete a preview branch (`supabase.branch-delete`)                                             | 4   | 3        | 3 per day     |
| Reset a preview branch (`supabase.branch-reset`)                                               | 3   | 3        | 4 per day     |
| List or download storage objects (`supabase.storage-object-read`)                              | 2   | 16       | 25 per day    |
| Upload or delete one object (`supabase.storage-object-write-one`)                              | 3   | 16       | 20 per day    |
| Bulk upload or delete of objects (`supabase.storage-bulk-object-write`)                        | 4   | 1        | 1 per day     |
| Issue a signed URL (`supabase.storage-signed-url-read`)                                        | 2   | 8        | 12 per day    |
| Create, modify or delete a bucket (`supabase.bucket-write`)                                    | 4   | 3        | 3 per day     |
| Change the project storage configuration (`supabase.storage-config-write`)                     | 1   | 1        | 2 per day     |
| List or read users (`supabase.auth-read-users`)                                                | 2   | 15       | 25 per day    |
| Create, modify or delete one user (`supabase.auth-user-write-one`)                             | 3   | 9        | 12 per day    |
| Set a user's password, email, phone or app metadata (`supabase.auth-user-credential-write`)    | 3   | 3        | 4 per day     |
| Generate a magic link, recovery or invite (`supabase.auth-generate-link`)                      | 2   | 3        | 5 per day     |
| Configure a SAML / OIDC identity provider (`supabase.sso-provider-write`)                      | 2   | 3        | 5 per day     |
| Configure a third-party auth provider (Firebase, Auth0, …) (`supabase.third-party-auth-write`) | 2   | 2        | 3 per day     |
| Change the project auth configuration (`supabase.auth-config-write`)                           | 3   | 1        | 2 per day     |
| List or read Edge Functions (metadata and body) (`supabase.functions-read`)                    | 2   | 12       | 20 per day    |
| Create, modify or delete the code of an Edge Function (`supabase.functions-body-write`)        | 3   | 10       | 15 per day    |
| Deploy a new version of an Edge Function (`supabase.functions-deploy`)                         | 3   | 4        | 5 per day     |
| Create, modify or delete a function secret (`supabase.function-secret-write`)                  | 3   | 2        | 3 per day     |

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
- Adding a built-in to the inert list is a one-line change in `query-sql.ts`, reviewed like an
  action. A new non-secret auth field shows redacted until added to the allow-list.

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
- `write_sql` on a data fix asks for more than `bulk-row-write` → a statement beside the row
  writes is not one: a schema statement adds `migration-write`, a `SELECT` or `SET` makes it all
  five. Send the row writes alone.
- `execute_sql` on an application table asks for `read-managed-schemas` → the query is unread.
- A preview branch refused `label-not-in-mission` → the mission does not hold the label
  `preview`, or the branch is not discovered yet: `list_branches` on its project.
