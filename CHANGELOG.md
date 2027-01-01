# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
The public product name is **v2**; the repository's internal plan calls the
same work **v5** (see the pivot ADR). Tags are `v2.x.y`.

## [Unreleased]

### Upgrade notes

- **Meta Ads 3.0.1: no `instagram_basic`.** The "Create & manage ads with Marketing API" use case
  does not offer it, and the token no longer needs it: alpha.56's note asked for it wrongly. The
  Instagram accounts an ad may show as are now those added to its ad accounts: in Business
  Settings, select the Instagram account, choose Add assets and add the ad accounts. An
  Instagram account found before only through a Page, and added to no ad account, is no longer
  listed.

### Added

- **Meta Ads 3.1.0: a customer-list audience built from hashed emails.** `create_custom_audience`
  creates an empty customer-list audience on an ad account of the mission;
  `add_audience_members` adds up to 10,000 members per call as SHA-256 hashes of trimmed,
  lowercased emails and answers what Meta counted, with Meta's note that applying them takes up
  to 24 hours. Two new rights on the ad account, `meta-ads.create-audience` and
  `meta-ads.add-audience-members`, which existing labels do not hold. Anything that is not 64
  lowercase hex is refused before Meta; no hash is written into a refusal or an error. Meta's
  refusal for Custom Audience terms not accepted says where the owner accepts them.

- **A file of any size goes to a bucket up a one-time upload link (S3 plugin 0.2.0, plugin SDK
  6.2.0).** `s3__create_upload_link` names a bucket, a key and the file's size, and answers a
  `curl -T` command to `PUT <instance>/upload/s3/<secret>`: one object, one upload of exactly that
  size within 15 minutes, no login. The gateway streams the body to the bucket (signed
  `UNSIGNED-PAYLOAD`, not yet tried on R2, OVH or Scaleway), up to 5 GiB; Node's server bounds an
  upload to 5 minutes, so the size depends on the agent's bandwidth. The link is decided, approved
  and counted as a write of the bucket when it is made; each upload is an entry of the mission's
  audit (`s3__upload`). The gateway keeps the secret's SHA-256 only. Still no write link of the
  bucket itself (spec §2.4). A plugin opens such a door with the SDK capability `objectUpload`.
  The MCP request body stays at 4 MiB.

- **The mission's catalog is a tool of the mission: `vaubaan__get_mission_catalog`.** An agent
  reads what `GET /mcp/catalog` answers (tools, labels and rules, resources, limits left, the
  whole instructions) without taking its key out of its configuration into a script. No
  argument, nothing counted, no approval. The server instructions and the agent guide now point
  to it; the endpoint answers as before (its tool list now names the new tool too).

- **The account page says why a service listed none of a type.** When the service refuses one of
  the lists a discovery reads, the plugin names the type and the refusal (`DiscoveredResources.unread`,
  plugin SDK 6.2.0); the page shows it beside that type, even empty, and the labels no longer
  read « Every one … is in a label ». Meta Ads 3.0.2 names Meta's refusal of the Pages or of an ad
  account's Instagram accounts, which 3.0.1 swallowed.
- **An ad account's ceilings where it is listed.** A plugin may name the metadata lists an owner
  fills (`ResourceType.ownerLists`, plugin SDK 6.2.0): Meta Ads 3.0.2's ad account row shows
  « Max daily budget per ad set: 80 EUR · Max bid: not set », and its Edit form says each
  ceiling's unit and role.
- **Each label card lists its resources and their settings.** Under « What an agent may do on
  each label », a card shows the resources its rules put in it, folded or not, each with its
  settings (a Meta ad account's ceilings) and a « Settings » link always visible; the separate
  list of resources at the bottom of the account page is gone (it stays on a revoked or unserved
  account). « Updated … Refresh » moves to the head of the labels table.
- **Meta Ads 3.0.2: an empty `list_pages` or `list_instagram_accounts` tells the agent what the
  owner does** (assign the Page with Advertise, or add the Instagram account to the ad account,
  refresh, pick the label), with Meta's refusal from the last refresh when there was one.
- **S3-compatible storage 0.1.0** (`@vaubaan/plugin-s3`): a new plugin for any S3-compatible
  bucket (Cloudflare R2, Tigris, Scaleway, OVH, Backblaze B2, MinIO, Supabase Storage; an
  endpoint may carry a base path such as `/storage/v1/s3`). An agent lists the files
  of a bucket, puts a file there (base64, about 3 MiB under the gateway's 4 MiB request bound),
  hands another tool a presigned read link (one hour by default, seven days at most) and
  deletes a file, each under an action of its own. No tool hands out a write link or the key.
  Not yet in the catalog.

### Removed

- **Mux 3.0.0: `create_direct_upload` and `get_direct_upload` are withdrawn.** Their answer handed
  the agent the upload URL Mux signs, a credential of its own (spec §2.4, the reason Miro's
  upload URL tools are not offered). An agent sends a video with `create_asset` and a public
  `https` URL (a bucket's read link), then reads it with `get_asset`. The action « Import a video
  from a URL or rename a video » keeps its id and default limit.

### Fixed

- **Supabase 8.4.0: `get_function_body` describes the deployed source files, one by one.** It
  asks Supabase for the sources in multipart, as `supabase functions download --use-api` does, and
  answers `entrypoint_path` and `files`: each file's path, size and SHA-256, never its content, to
  compare with `sha256sum` of a local copy or `deploy_function`'s `sent_files` (checked on a live
  project: equal, each path prefixed `source/`). When Supabase does
  not unbundle the deployment, `files` is null, `reason` gives Supabase's answer and `bundle` the
  bundle's size, SHA-256 and media type (the answer of 8.2.1 to 8.3.0, now under `bundle`).
- **Supabase 8.3.0: deploy an edge function from a file on disk.** `create_deploy_link` makes a
  one-time upload link of the gateway (§4.1 quinquies, owner decision P1058), decided and approved
  as `deploy_function`: the agent runs `curl -T <file> <link>` once within 15 minutes, the gateway
  streams the file into the deploy as the function's entrypoint, and curl prints Supabase's answer
  with `received_file`, the size and SHA-256 of the bytes received. One file per link, up to
  20 MiB; the bytes never pass through the model. Each deployment is one audit entry
  (`supabase__deploy_upload`). Needs a gateway with upload links (plugin SDK 6.2.0).
- **Supabase 8.2.2: `deploy_function` answers what it sent, file by file.** Next to Supabase's
  answer, `sent_files` lists each file's name, size and SHA-256 of its UTF-8 bytes, as the gateway
  sent them: the agent compares them with `sha256sum` of its copy. What Supabase's own
  `source_sha256` covers is not documented.
- **Supabase 8.2.1: `deploy_function` deploys.** It sent the bundle as JSON, and Supabase's
  `/functions/deploy` takes multipart/form-data only: every call failed with 400 "Invalid
  multipart boundary", whatever its size. The bundle now goes as a `metadata` field and one `file`
  part per file; the answer carries `version`, and `source_sha256` / `ezbr_sha256` when Supabase
  gives them. `get_function_body` failed with "the answer is not JSON": Supabase serves the
  deployed bundle as a binary file, not the source. It now answers the bundle's size, SHA-256 and
  media type, never its bytes.
- **Brevo 2.0.1, Gmail 5.0.1, Outlook 2.0.1, Resend 2.0.1: the mission's catalog tool is named
  right.** Their texts pointed agents to `vaubaan__get_catalog`, the management plugin's catalog of
  resource types and actions; they now name `vaubaan__get_mission_catalog` (P1003).
- **Meta Ads 3.0.3: the ceiling texts say where the ceiling is now.** The ceiling refusal, the
  token help and the connect guide pointed to « Edit » on the ad account's row; they now name
  « Settings » on the ad account's line in its label's card.

- **`s3__put_object` no longer stops on its own base64 check past about 4 MiB**: the grouped
  pattern overflowed V8's stack (`RangeError`); the check is now linear.
- **`vaubaan__upload_plugin` declares the archive size it can take**: about 3 MB decoded, what the
  4 MiB MCP body lets through; it said 16 MB, which the door refused. A larger archive goes
  through Administration › Plugins.

- **Meta Ads 3.0.2**: the refusal of a budget or bid over the ceiling no longer asks for a refresh
  (the next call reads a saved ceiling) and says where the owner sets it: under Edit on the ad
  account's row of the account page.
- **Meta Ads 3.0.1** lists the Instagram accounts from each ad account's Instagram accounts, the
  list Meta's Instagram ads guide reads, instead of the Page's linked account, which needs
  `instagram_basic`. The connect guide asks for five permissions, and says how to add an Instagram
  account to the ad accounts.
- Administration › Plugins no longer logs a « pinned actions unreadable » warning for each
  version kept from SDK 5 at every display: a build for another SDK is shown as out of range
  without reading the `actions.yaml` it never had.

## [2.0.0-alpha.56] - 2026-12-25

### Upgrade notes

- **Meta Ads 3.0.0: generate a new System User token to prepare whole campaigns.** The token now
  needs `pages_show_list`, `pages_read_engagement`, `pages_manage_ads` and `instagram_basic`
  beside `ads_read` and `ads_management`, and each Page the ads show under must be assigned to
  the system user with the task Advertise. An older token still reads and steers ads, but lists no
  Page, so no creative can be built.
- **GitHub 9.0.0: protected-branch writes, migration 0085.** Migration 0085 gives `github.protected-branch-write`, with the same ask and limit as `github.branch-write`, to every label that holds `github.branch-write` and may hold a protected branch, such as the Protected label. It gives it to no other label, so nothing widens. A label whose rules keep protected branches out, such as Work, now writes working branches only. Owners see the new action on those labels and in requests. The dry run counts the labels given it, and lists the labels left without it as its one loss.
- **A push to a protected branch or to a new branch now always asks.** GitHub 9.0.0 puts a write
  on the default branch, on a branch GitHub protects and on a branch the account does not list
  yet behind `github.protected-branch-write`, which every template asks for; a branch a push
  creates is treated as protected until discovery lists it, a few seconds after.
- **Until 2.0.0-alpha.56 is installed, a plugin page may say a newer version needs a newer
  gateway.** GitHub 9.0.0, Supabase 8.2.0, Vercel 6.2.0, Railway 8.2.0, Cloudflare DNS 6.2.0 and
  Upstash Redis 6.1.0 are built for plugin SDK 6.1.0; an older gateway keeps the versions it runs.

### Added

- A GitHub account's setting "Files a push may change" (GitHub 8.1.0): a git push of more than 300 files per ref is reviewed when the owner raises it, up to 5000; the review lists the changed paths by comparing the two trees, past the 300 GitHub's comparison lists.
- **Meta Ads plugin 3.0.0: prepare a whole campaign, paused, and launch it in one act.** Pages and
  Instagram accounts are resources the mission picks (ADR
  a-meta-page-is-a-resource-the-mission-picks); eleven tools list them, the custom audiences and
  pixels, create paused ad sets within the ad account's ceilings, import images (base64, 8 MB at
  most) and videos (by an address Meta fetches), build image, video and carousel creatives under a
  Page of the mission, create paused ads, and launch a campaign: its ads, ad sets, then the
  campaign, after checking every budget and bid against the ceilings again. New actions
  `read-pages`, `read-audiences`, `upload-media`, `advertise-as-page`,
  `advertise-as-instagram`; `create-paused` and `activate` cover the new creations and the
  launch (spec meta-ads, P975 decided, P976 working assumption).

### Changed

- **A call reaching several labels raises one request for everything it lacks.** A call refused
  `action-not-granted` (a merge from a working branch into `main`, a release cut from `main`)
  now raises one "grant this action" listing each missing action in the label its part landed
  in, whether one or several of its labels refused it; before, it raised none when one label
  refused it, and asked for the first label alone when several did. The refusal carries the
  request's URL; the request page shows every label and action, takes a limit, period and ask
  for each, and one yes grants them all.
- **Requests and the Activity name the resources** (T143). The head of an approval, its row,
  the mission's waiting rows and the Activity read a resource by the name the account gave it
  when the call was decided — "Ask Railway's agent to act · api/production", no longer its
  project and environment ids —, the ref beside it in small type; "Touches" lists each part as
  the action's label and the resource's name, the technical form one click away; a ref with no
  name known has its long opaque ids shortened (`9d6150be…`), whole on hover. The Activity's
  "Where" of an SDK 6 call is written again, read off its parts (lost since step 17b). Migration
  0084 adds `audit.resource_name` (additive, no dry-run report); entries written before keep
  their refs.

- **GitHub 9.0.0: a write on a protected branch is its own action, `github.protected-branch-write`**, which `github.branch-write` no longer grants (risk model §7.4). Protected means the default branch, a branch GitHub protects (protection rules or rulesets), or a branch the account does not list yet. A branch a `git push` creates counts as protected until the discovery the push starts lists it, whatever its name: a mission holding only working-branch labels creates a branch with `create_branch`, then pushes once discovery has listed it (a few seconds). The new action is asked under every template, at the Careful limit (SDK: an action may declare `always_asks: true`).

### Security

- **A call by a resource's name tells the agent nothing of what lies outside its mission**
  (threat model A51). On Supabase (8.2.0), Vercel (6.2.0), Railway (8.2.0), Cloudflare DNS (6.2.0)
  and Upstash Redis (6.1.0), a project, zone or database the account holds outside the mission
  under the same name no longer turns a call by name into a refusal: the call acts on the
  mission's resource. A name no mission resource bears is refused `label-not-in-mission` word for
  word as a name the account does not list, whatever the account holds; when exactly one resource
  outside bears it, only the reach request the person answers names it. A printable value that is
  no ref (up to 256 characters) is refused the same way instead of as malformed. A name several
  mission resources share is `call-declined`, naming those resources' refs only. Calls by ref are
  unchanged.

### Plugin SDK

- **SDK 6.1.0**: `PartsAccount.reached` (the refs of the account's resources the mission reaches,
  which the gateway gives on every split), `resourceByName` (a name resolved among them first), `givenName` and
  the kit's `assertNamesStayInMission`, run by every SDK 6 plugin's suite. An action may declare `always_asks: true`: every trust template asks for it, at the Careful limit (ADR an-action-may-always-ask), for an action whose damage cannot be undone. The five plugins above
  declare `^6.1.0`: the gateway moves before the catalog.

## [2.0.0-alpha.55] - 2026-12-24

Release R3: the gateway runs the plugin SDK 6.0.0 and only it. 2.0.0-alpha.55 is the R3
release.

### Upgrade notes

- **Update the gateway the same day as the catalog.** Every plugin of the catalog is now an SDK 6
  build (`^6.0.0`): this release refuses every 5.x build, and a 5.x gateway refuses the 6.x
  builds. At its first start this release replaces each installed plugin with the catalog version
  it knows.
- **Read the migration dry run before the deploy.** Migration 0083 moves every account's rights
  to SDK 6 in one pass. It carries over no right that SDK 6 decides elsewhere, and the dry run
  names each mission and label concerned, by id
  ([handbook](docs/handbook/gateway-release-and-migration.md), "R3: what owners give again after
  the update").
- **Vercel: `deploy` and `env-var-write` held on a project label stop serving.** SDK 6 decides
  them on the environment. Give them again on a label of the environment type and pick it in the
  missions the dry run names. On the gateways rehearsed this came to 6 rights per mission
  affected; nothing else was lost or widened.
- **GitHub: some labels may lose branch writes.** 0083 takes the strict union of the protected
  names. A label whose rules may take `main`, `master`, `prod`, `production`, `release-*`,
  `release/*` or a branch GitHub protects loses `branch-write`. The dry run lists each one by
  label and mission, and the administrator gives it back by hand. The other way round, a 5.x
  label holding both feature-branch writes and protected merges, whose rules take names outside
  the 5.x feature names (`develop`, `feature-x`, `release/1.4`), now writes them through
  `branch-write`, where 5.x asked for `github.uncategorized-write`. The dry run lists these too.
- **Old permission groups become single actions** (GitHub CI, secrets and variables; Notion). Trust
  levels become per-label templates, and presets become default rules written when an account is
  connected. Vercel and Supabase service labels become resources and fields.
- **Resources stored without a type that 0083 cannot tell** are refused until the account's next
  discovery: at most an hour, or at once from the account page's refresh.

### Refusals and requests that change

- **The source of a copy is read** (risk model §2.1):
  - GitHub `create_branch` reads the branch it copies.
  - `merge_pull_request` requires `head`, and reads it: it is refused when the real head differs
    or belongs to a fork.
  - `create_release` reads the branch of `target_commitish`; a SHA is declined.
  - Supabase `reset_branch` reads the parent project's schema: a parent outside the mission is
    refused.
  - Outlook `create_reply_draft` needs `read-any-sender` and `read-mailbox`. New grants default to
    100 and 120; existing labels keep their stored quota, so raise it if drafts hit
    `budget-exhausted` sooner.
  - GitHub Projects `add_project_item` adds drafts only.
- **`git push` refuses a ref whose commits come neither from the pack nor from a branch the
  mission reads**, before anything is stored (bounds: 250 commits, 20 compares). A branch created
  outside the gateway is a base for a push only once a discovery lists it.
- **One write action on GitHub branches.** Any branch write is `github.branch-write`. Under
  Trusting on the `protected` label, a write to `main` passes without a yes; keep Careful there to
  be asked.
- **A branch created by `git push` is sorted by its name** until its discovery: `feat/*` lands in
  work, `main` and `release/*` in protected. A branch GitHub protects by another pattern counts as
  ordinary until then. A branch GitHub holds that the account does not list yet is refused and
  nothing is asked: push again in a few seconds. A branch GitHub protects by a ruleset moves to the
  protected label at the next discovery, so some writes that passed are then refused.
- **A step back: a call reaching several labels and refused in exactly one raises no access
  request** (refused in several: one request, for the first label). In 5.x a refused GitHub
  `create_release` or a merge into `main` raised one; they no longer do.
  - Tools concerned: GitHub `create_branch`, `create_pull_request`, `update_pull_request` (new
    base), `merge_pull_request` and `create_release`; Railway `railway-agent` and `list-services`;
    Supabase `reset_branch`; Vercel `upsert_env_var` (several targets) and `delete_env_var`.
  - Once both resource types are sorted, also the sending, drafting and event tools of Brevo,
    CalDAV, Gmail, Google Calendar, Outlook and Resend whose call names several correspondents or
    attendees.
- **A refused call on a resource just created**, before its discovery, raises no request. Its hint
  says "just created… Retry in a few seconds; nothing was asked". The `action-not-granted` hint no
  longer says "with this refusal's request".
- **Outlook: before the first discovery, a call on calendar `default` is refused**
  (`label-not-in-mission`), and its reach request names `default`. Name a calendar by its id, or
  wait for the discovery: at connection, then hourly, or from the account's Refresh.
- **Railway: a deployments, status or logs read naming no environment is refused**: name
  `environmentId`.
- **Known, accepted for R3** (threat model A51): on Supabase `project_ref`, Vercel `projectId`,
  Railway `projectId`, Cloudflare DNS `zone_id` and Upstash Redis `databaseId`, a name shared with
  another resource of the account tells one bit (that such a resource exists), and nothing of it.
  On Supabase, Vercel and Upstash a malformed name gets `call-declined` while an existing name
  outside the mission gets `label-not-in-mission`. Resolved by the mission after R3.
- **Fixed before R3**: on 2.0.x a Supabase branch tool called with the name of a project outside
  the mission returned its ref. A name and its ref no longer share a reach request.
- **Smaller visible changes**:
  - `vaubaan__list_my_accounts` no longer returns `label_read_on_call`.
  - Railway sorting accepts any environment name; Gmail's sorting field is called `address`.
  - Five action labels and some resource nouns are renamed.
  - History shows a 5.x-only action id raw.
  - A discovery cut short by the page cap deletes nothing.
  - Rows on the waiting page come from SDK 6 facts (`vercel.deploy` and `vercel.env-var-write`
    2→3, `gmail.draft-to` 2→1).
  - The MCP door reads a request body once, within 4 MiB (413 beyond).
  - The SDK no longer refuses a read-write credential on tools that only read: the catalog review
    checks it by hand.
  - Meta Ads `list_ad_accounts` and Brevo `list_domains` / `describe_zones` lose `env`.
  - Vercel environments gone from discovery are cleaned, and a hand placement survives.
  - An account's root row is no longer deleted at each start.
  - The Labels page calls the rights picker a template. The site's page "Rows by trust level"
    (`/docs/reference/trust-levels`) is gone, with no redirect.
  - The site's drawings still show the 5.x model until they are redrawn.

### Added

- **Supabase 8.1.0: `write_sql`, SQL that writes rows without a migration.** It runs on the
  writable query endpoint, so nothing lands in the project's migration history; `execute_sql`
  stays read-only. Its SQL is read like a migration's: row writes alone need the bulk row write
  alone, any other statement what a migration would, and SQL the gateway cannot read every write
  permission at once. The bulk row write's default limit rises to 8 a day (a new use case: correct
  the rows a support ticket points at). The token needs Database at Read and write (Full access
  already sets it).
- **The SDK 6 contract, beside 5.x** (`@vaubaan/plugin-sdk`, lot 7). A plugin may declare its
  resource types from a root, the actions of each type, the actions each tool may carry, and how
  a call splits into parts (one resource and one action each), with demo data and use cases that
  set its default limits. `vaubaan`, `ssh`, the template and `github` declare it (github 8.0.0,
  ssh 4.0.0, vaubaan 2.0.0); every other plugin stays on 5.x until lot 8 ports it, and no ported
  plugin is pinned in the catalog before the release of the switch to 6.0.0.
- **GitHub 8.0.0: a pull request from a fork's branch is declined.** On SDK 6 a call is decided on
  the repository's own branches, and a fork's head (`owner:branch`) names none of them:
  `create_pull_request` declines it, saying why, and its description tells the agent to open the
  pull request from a branch of the repository. 7.x opened it.
- **A call of an SDK 6 plugin is decided on its parts.** Each part's resource is placed in a
  label by the account's rules, then its right, limit and ask are read; a call the plugin splits
  into no part is refused `call-declined`, never sent to a catch-all action. The audit keeps the
  parts (`audit.parts_json`, migration 0081). A resource keeps its parent and the fields its rules
  read (`account_resources.parent_ref`, `fields_json`, migration 0080).
- **A plugin's default rules are written when an account is connected**, labels with no rights;
  no preset is offered for an SDK 6 plugin. A rule that cannot decide (a field the call does not
  give) leaves the resource in Unsorted, and the refusal and the "sort this resource" page name
  that rule.
- **A creation outside the mission is warned first**: an SDK 6 creating call places the new
  resource's name by the rules before it runs; one that would land outside the mission needs
  `vaubaan_confirm_create`. The created resource is reached at once, or asks to be sorted once
  discovered.
- **`/mcp/catalog` marks the tools no picked label can ever let pass** (`callable: false`);
  `tools/list` keeps every tool, so a refused call can still raise its request (P824).
- **The SDK 6 porting guide** (`docs/handbook/plugin-sdk-6-porting.md`). Where each 5.x id of a
  plugin goes (its successor, or nothing), its zone lists and its qualifiers (a 5.x qualified
  right such as `vercel[prod].deploy` goes only to its qualifier's label, never to the base id)
  are frozen in migration 0083's inputs, the one record of them.

### Changed

- **`vaubaan-plugin try` shows how the plugin splits a call** (`@vaubaan/plugin-cli` 0.7.0): each
  part with its resource type, resource and action, or the split's refusal with the plugin's
  reason (exit 1). It decides nothing any more: `--accept` and `--trust` are gone (a usage error),
  and so are the slices, risks and decision it printed. The scaffold's skill `vaubaan-classify`
  becomes `vaubaan-parts`, on the split.
- **SDK 6.0 breaks the run-time contract** (`@vaubaan/plugin-sdk` 6.0.0, `SDK_CONTRACT_SINCE`
  6.0.0). A 6.x build declares `^6.0.0` alone: this gateway refuses every 5.x build by its range,
  and at its start replaces an installed one from the catalog version the release knows, or sets
  its service aside; a 5.x gateway refuses the 6.x builds. Every plugin of the repository is
  ported, so none is kept out of the build. The catalog publishes the 6.x builds the same day as
  this release.
- **The rights of every account move to SDK 6, in one migration** (0083). Each old permission
  id moves to its action or drops; merging keeps the strictest and never widens; a right outside
  its label's type, held through "not labelled", or qualified on a narrower label drops. Vercel's
  and Stripe's qualified rights become the labels `production`, `preview`, `development`, `live`,
  `test` with their rule; zone lists become `internal`, `allowlist`, `self` labels of the
  correspondents or guests (never a webmail domain); Gmail's correspondent labels become sorting
  labels (an exact address or @domain; the rest is listed by its shape for sorting by hand), and
  its mailbox label folds into the root: a mission keeps the actions it had, never one more.
  Brevo's and Resend's sending domains, Axonaut's company file take their SDK 6 type. The
  migration stops on what it cannot place, and its dry run names the account by its id.
- **An SDK 6 plugin's `execute` reads the account's root, whether or not the mission picks the
  root label** (`ExecuteContext.root`, required: the root `parts` split the call on, `null` on a
  5.x plugin or when it is missing or ambiguous). It is there to read only (a calendar home, a
  mailbox, to find where a call goes): it is not among what the mission reaches and carries no
  right, so a call acting on the root itself is still refused without the root label. The git
  door's contexts carry it too; `resourcesWithRoot(ctx)` is what a plugin reads a call against.
  Google Calendar's `primary`, and Outlook's `default` calendar and mailbox, now resolve on a
  mission that holds the calendar or the mailbox without the root. Plugin tests build their
  contexts with the kit's `executeContextOf`.
- **The Correspondents section serves SDK 6 accounts, on their labels.** On an account whose
  plugin declares correspondent types (`correspondentType`, now marked `correspondent: true`,
  at most one under a parent), the section shows one part per type (Outlook: the people of the
  mailbox, the attendees of its calendars) and writes labels of the account's sorting at it: one
  rule of patterns and addresses each, the missions that pick it listed, and a line linking a
  label with no right to the Labels page, where its rights are set. A label whose rule the
  Labels page wrote in another form is shown read-only, never flattened. Resend's and Brevo's
  recipients get the section now, a calendar's attendees when it is ported. On such an account a label a
  mission picks may now be renamed (it keeps its picks); deleting it is still refused while one
  picks it. `GET /api/accounts/<id>/correspondents` answers `{ account_id, sorted, parts }`, one
  part per type with its labels, and `POST` takes the `type` of the part the label goes to (5.x
  accounts too: their one level).
- **The kit proves a refusal of `parts()` states no fact of a resource either.**
  `assertDeclinesTellNothing(plugin, options?)` (renamed from `assertDeclinesNameNothing`, no
  alias) also gives every fact of the samples' resources (fields, metadata) another value, numbers
  once well above and once well below: a refusal must carry none of them and read the same. A
  plugin none of whose declined samples carries a fact fails unless it declares
  `{ noFacts: '<reason>' }`; one whose samples belie its exemption fails too. Samples now carry
  the facts discovery writes (`_template`, axonaut, context7, mux, ssh, upstash-redis, vercel, and a
  Gmail correspondent's domain);
  github, github-org and vaubaan run the check; Brevo tells a list from a sending domain by its
  declared type, no longer by `metadata.kind`.
- **A refusal of an SDK 6 plugin's split names and counts no resource, and a resource the call
  leaves out is never deduced.** `parts` sees every resource of the account, the mission's and
  the others: a refusal repeats only what the agent gave and points to the plugin's list tool. A
  resource below the root must be named, even on an account that holds one; the root is read from
  the account's declared root or a constant, never from "the only resource" of the list;
  `rootResourceOf` answers nothing when two resources carry the root type, and `parts` declines
  with `ROOT_UNKNOWN` (now "missing or ambiguous"), never taking the first.
  `assertDeclinesTellNothing` (`@vaubaan/plugin-sdk/testing`) checks it with decoys cloned from
  the samples' resources. Per plugin:
  - cloudflare-dns 6.1.0: `zone_id` required; no zone named or counted in a refusal;
  - vercel 6.1.0: `projectId` required on project tools; no project named or counted;
  - railway 8.1.0: `projectId` or an `environmentId` that names its project required; no project
    named or counted;
  - fly 2.1.0: `app` required on app tools; no app counted;
  - github-projects 2.1.0: the project is the account's root, read with `rootResourceOf`;
  - ssh 4.1.0: `host` required, in the tool's schema too;
  - the template 0.6.0: `workspace` required.

- **On an SDK 6 account, a label offers the actions of its type only.** A right on another
  type's action is refused at save, naming the action and the label's type (risk model §4.7).
- **An SDK 6 plugin is described without 5.x qualifiers**: `definePlugin` builds its catalog
  without `acceptable_in_envs` and `vector_overrides`, which stay in its `risk-catalog.yaml` as
  the record the migration of rights reads. SDK 6 refuses `paths.serviceLabels` and a qualifying
  label level, and an SDK 6 account has no `account_labels`.
- **The OAuth broker on the rebuilt Node 26.15.1 base** (`@vaubaan/oauth-broker` 0.6.1):
  `node:26.15.1-bookworm-slim` at its new multi-architecture digest, as the gateway since
  2.0.0-alpha.54. Its provider table is unchanged.
- **GitHub Projects (plugin 2.0.0) declares SDK 6.** The project is the root resource and every
  call is one part on it; the actions keep their ids, the catch-all
  `github-projects.uncategorized-write` drops (its porting table), and changing a card is one
  action whatever its fields. Its demo board and six use cases size the default limits (handbook
  github-projects).
- **GitHub Organization (plugin 2.0.0) declares SDK 6.** The organization is the root, listed
  first by discovery, its secrets and variables under it with their visibility as a rule field;
  the actions keep their ids, the catch-all `github-org.uncategorized-write` drops (its porting
  table). Its demo organization and eight use cases size the default limits (handbook
  github-org).
- **Railway (plugin 8.0.0) declares SDK 6.** The account is the root, listed first by discovery,
  its projects under it and each project's environments under the project, as before: a deploy,
  a variable write or a read of the logs lands on the environment it names. The actions keep
  their ids, the catch-all `railway.uncategorized-write` drops (its porting table). Its demo
  account and eleven use cases size the default limits (handbook railway).
- **Fly.io (plugin 2.0.0) declares SDK 6.** The organization is the root, listed first by
  discovery, its apps under it; machines, volumes, secrets, addresses and certificates stay
  actions on the app. The actions keep their ids, the catch-all `fly.uncategorized-write` drops
  (its porting table). Its demo organization and eighteen use cases size the default limits
  (handbook fly).
- **Cloudflare DNS (plugin 6.0.0) declares SDK 6.** The account is the root, listed first by
  discovery, its zones under it; records stay actions on the zone, an apex, wildcard, MX or NS
  record an action of its own. The actions keep their ids, the catch-all
  `cloudflare-dns.uncategorized-write` drops (its porting table). Its demo account and fifteen
  use cases size the default limits (handbook cloudflare-dns).
- **Vercel (plugin 6.0.0) declares SDK 6.** The team is the root, listed first by discovery, its
  projects under it and each project's production, preview and development under the project:
  a deploy and an environment variable land on the environment, so production sits in its own
  label. The actions keep their ids, the catch-all `vercel.uncategorized-write` drops (its
  porting table), and the five toolbar thread tools, always refused, are left out of the tool
  list. Its demo team and eleven use cases size the default limits (handbook vercel).
- **Context7 plugin 2.0.0 declares SDK 6.** The library index is the root, the account itself,
  its ref a constant; both tools are one action on it, with no resource argument,
  `context7.query-docs`, its id kept. The catch-all `context7.uncategorized-write` is gone and
  its rights drop (porting table). Demo data and two use cases size the default limit (handbook
  context7).
- **Asana plugin 2.0.0 declares SDK 6.** The account (the token's user) is the root, its
  workspaces under it and the projects under each, with the rule field `team`; discovery lists
  all three. A call names its project, even when the mission has one. Every action keeps its id
  and its 5.x split; the catch-all `asana.uncategorized-write` is gone and its rights drop (porting table). Default limits come
  from five use cases on demo data, by the lot 8 rule of the margin (handbook asana).
- **Axonaut plugin 2.0.0 declares SDK 6.** The company file the key opens is the root, the
  account itself, holding every action; discovery lists it alone and a call needs no `account`. Every
  action keeps its id and its 5.x split; the catch-all `axonaut.uncategorized-write` is gone
  and its rights drop (porting table). Default limits come from eleven use cases on demo data,
  by the lot 8 rule of the margin (handbook axonaut).
- **Miro plugin 2.0.0 declares SDK 6.** The team is the root and its boards the one type
  under it; discovery lists both, and a new board is named on the team before it exists, so the
  rules place it. Every action keeps its id and its 5.x split; the catch-all
  `miro.uncategorized-write` is gone and its rights drop (porting table). Default limits come
  from six use cases on demo data, by the lot 8 rule of the margin (handbook miro).
- **Notion plugin 2.0.0 declares SDK 6.** The workspace is the root, its teamspaces and the
  private pages the spaces under it; discovery lists the workspace (its id from
  `notion-get-self`) and every space. A call names its space, even when the mission has one.
  Every action keeps its id and its 5.x split; the
  catch-all `notion.uncategorized-write` is gone and its rights drop (porting table). Default
  limits come from twelve use cases on demo data, by the lot 8 rule of the margin (handbook
  notion).
- **Upstash Redis plugin 6.0.0 declares SDK 6.** The account (named by its email, Upstash's
  only name for it) is the root and its databases the one type under it; discovery lists both,
  a new database is named on the account before it exists, and a database whose name holds
  `prod` is labelled production by default. A data call names its database, even when the
  mission has one. Every action keeps its id and its 5.x split; the
  catch-all `upstash-redis.uncategorized-write` is gone and its rights drop (porting table).
  Default limits come from eight use cases on demo data, by the lot 8 rule of the margin
  (handbook upstash-redis).
- **Resend plugin 2.0.0 declares SDK 6.** The account is the root, its sending domains
  (`sending-domain`) and segments under it, and the recipients of a send under the domain it
  leaves from, sorted by rules on the address and its domain: a send is `send-from` on its
  domain and `send-to` on each distinct recipient, each of which must pass, and a batch adds
  `send-batch` on each domain. The zone lists of each domain become its recipient labels
  internal and allowlist (`porting/zone-labels.yaml`); the external zone has none. A broadcast is
  held to its segment and to `broadcast-from` on its domain; sending one names that domain
  (`sender_domain`, required), checked against the broadcast before it goes. Default limits come
  from twelve use cases on demo data, by the rule of the margin (handbook resend).
- **Mux plugin 2.0.0: the SDK 6 declaration.** The environment is the root and only resource
  type; seven actions with the 5.x ids, a delete still carrying the write it ends; demo data and
  eight use cases size the default limits (handbook mux). The fallback
  `mux.uncategorized-write` drops (`porting/action-ids.yaml`). A call runs on the account's own
  environment; one naming another is refused without naming the account's.
- **PostHog plugin 2.0.0: the SDK 6 declaration.** The account is the root, listed by discovery
  as `account`; its projects are under it and carry every part. Five actions with the 5.x ids, a
  flag delete still carrying the flag write; demo data and nine use cases size the default limits
  (handbook posthog). The fallback `posthog.uncategorized-write` drops. A call names its
  `project`, now required, even when one alone is known; a refusal names and counts no project.
- **Stripe plugin 2.0.0: the SDK 6 declaration.** The Stripe account is the root; each mode is a
  resource under it with the rule field `mode` (default rules `live` and `test`), never a
  qualifier. Seventeen actions with the 5.x ids, each sample giving the actions the 5.x
  classifier gave as risks; demo data and twelve use cases size the default limits (handbook
  stripe). The fallback `stripe.uncategorized-write` drops. A call names its mode (`account`,
  now required), even when one alone is known; a refusal names and counts no mode. The 5.x
  service labels `live` and `test` become the labels of each mode (`porting/qualifiers.yaml`).
- **Supabase plugin 8.0.0: the SDK 6 declaration.** The account is the root, listing the
  mission's projects; each project and preview branch sits under it with the rule field `type`
  (`main`, `preview`). The ids get one dot (`supabase.auth.read-users` becomes
  `supabase.auth-read-users`, porting table); `supabase.row-write-one`,
  `supabase.auth.bulk-user-write` and the fallback drop, as no tool reached them. Demo data and
  thirteen use cases size the default limits (handbook supabase). `get_project` names its
  `project_ref` like every other call, even when one project alone is known; a refusal names and
  counts no project and sends to `list_projects`. The service label `preview` drops: the field
  `type` carries it.
- **Meta Ads plugin 2.0.0: the SDK 6 declaration.** The business (the system user the token
  stands for) is the root, listing the ad accounts; each ad account sits under it with its
  ceilings as before. Six actions with the 5.x ids; demo data and six use cases size the default
  limits (handbook meta-ads). The fallback `meta-ads.uncategorized-write` drops. A call names
  its `ad_account`, now required, even when one alone is known; a refusal names and counts no ad
  account and sends to `list_ad_accounts`. A budget or bid refusal repeats the amount and states
  no fact of the ad account (ref, ceiling, currency, whether one is set): one sentence answers an
  amount above the ceiling, an empty ceiling and an unknown currency.
- **Brevo plugin 2.0.0: the SDK 6 declaration.** The account is the root; sending domains and
  lists sit under it, and each domain's recipients under the domain, sorted by rules. A send is
  `send-from` on its domain and `send-to` on each recipient; a campaign also answers for its
  domain (`campaign-from`), and `send_campaign` takes a required `sender_domain`. The zone lists
  become the labels Internal and Allowlist (`porting/zone-labels.yaml`); the external zone has
  no label. Demo data and ten use cases size the default limits (handbook brevo). A refusal of
  an unknown domain or list sends to `list_domains` or `list_lists`.

- **Google Drive 2.0.0 declares SDK 6.** The Google account is the root and each drive or folder
  a resource under it; the four actions keep their ids, the catch-all write falls. Its default
  limits now come from its use cases replayed on its demo data, with the margin of each action's
  row (handbook google-drive).

- **OneDrive 2.0.0 declares SDK 6.** The Microsoft account is the root and each drive or folder a
  resource under it; the four actions keep their ids, the catch-all write falls. Its default limits
  now come from its use cases replayed on its demo data, with the margin of each action's row
  (handbook onedrive).

- **Gmail 5.0.0 declares SDK 6.** The mailbox is the root and the correspondent a type under it,
  named by calls by its address and sorted by the user's rules on the address and its domain:
  reading from, drafting to and sending to are actions on each correspondent, the mailbox's own
  address included, `read-any-sender` on the mailbox when the sender is unknown,
  `sensitive-label-write` for a label marked sensitive. The self zone becomes the label `self` at
  the migration; the automated zone, the batch label write and the catch-all fall; no default
  rule trusts anyone. Default limits come from its use cases (handbook gmail).

- **Outlook 2.0.0 declares SDK 6.** The Microsoft account is the root, holding the calendar list
  and free/busy; the mailbox and each calendar hang under it. Who a mail is from or to and who an
  event invites are correspondents and attendees named by calls and sorted by the user's rules on
  the address and its domain; a message whose sender is unknown is `read-any-sender` on the
  mailbox. The internal domains, the allowlists and the account's own address become the labels
  `internal`, `allowlist` and `self` at the migration; the external and automated zones and the
  catch-all fall. A draft to someone outside the old zones is no longer refused by the plugin.
  Default limits come from its use cases (handbook outlook).

- **Google Calendar 2.0.0 declares SDK 6.** The Google account is the root, holding the calendar
  list and free/busy; each calendar hangs under it, and each person or meeting room an event
  invites is an attendee under the calendar, sorted by the user's rules on the address and its
  domain (`google-calendar.invite`). Each calendar's internal domains become the label `internal` at
  the migration; the external invitation and the catch-all fall. Default limits come from its use
  cases (handbook google-calendar).

- **CalDAV 2.0.0 declares SDK 6.** The calendar home is the root and each calendar hangs under it;
  each person a write concerns is an attendee under the calendar, sorted by the user's rules on the
  address and its domain (`caldav.notify-attendee`). The company domains and approved contacts
  become the labels `internal` and `allowlist` at the migration; the external zone and the catch-all
  fall. A change or a deletion is now refused when the event concerns anyone the call does not
  name, whatever their zone. Default limits come from its use cases (handbook caldav).

### Removed

- **The gateway's single-resource reading (`single_resource`).** The account page's sorting view
  no longer carries `single_resource`, and a mission account no longer names its one resource:
  under SDK 6 an account of one resource is a plugin whose root is its only type, every action a
  root action, decided on the built-in root label (risk model, "Single-resource accounts"). No
  screen read the field. The SDK's `paths.singleResource` and the website's resource-tree page
  stay until the catalog leaves `ServicePlugin` (step 17b); the label migration of SDK 5 accounts
  still reads it.

### Fixed

- **Supabase 7.0.2: `apply_migration` no longer says a migration that writes rows is refused on
  prod.** That refusal ended with catalog 12 (labels): whether a row-writing migration may run on
  a project, production included, is the mission's choice per label and trust level. Agents read
  the old description and gave up on writes a mission allowed. The "Change data" narrative says
  the same (catalog 14). No risk, pattern or classification changed.
- **The account itself shows in its root label, never in Unsorted.** On an SDK 6 account (a
  GitHub repository, a Vercel team), the root resource was read through the rules: it showed as
  unsorted, or in a label of branches that a rule like `name *` caught it in, and "Put in…"
  offered to place it by hand; a mission listed it among a branch label's resources (issuance, the
  mission page, the kit). It is now in the built-in label root everywhere, caught by no rule and
  never offered by hand; what a call on it is judged by does not change.
- **The migration dry run reads the configuration's pins without `--db`.** It loaded the
  configuration a second time for the plugins section, after the first load had scrubbed its
  secrets from the environment; that load failed and the section always said "pins: not read, no
  configuration (plugins.dir)". The configuration is now loaded once and passed down.
- **Opening a label gives it only its own level's actions; the mission's lines now match the
  label's preview.**

## [2.0.0-alpha.54] - 2026-12-20

### Added

- **`npm run release:check-pins`, before a tag.** It downloads every catalog version the release
  pins, checks its sha256 and the catalog's signature, and loads it with the release's plugin
  SDK as a start would; one refused fails it. `release:prepare` now also refuses a catalog that
  lags the repository: a plugin of `plugins/` missing from the index or older there (coding
  workflow, "Cutting a release").
- **`vaubaan__request`, the agent's one request tool.** Given a request of its mission, by id or
  URL, it reads the state, stores the agent's reason (the last replacing the one before), and with
  `timeout_seconds` waits for the answer (ADR bounded-wait-for-a-decision).

### Changed

- **Base image Node 26.15.1, rebuilt upstream** (`node:26.15.1-bookworm-slim` at its new
  multi-architecture digest), for the gateway and the OAuth broker (the broker ships it in its own
  release).
- **What no rule places is in the Unsorted label of its type.** Each resource type of an account
  has a built-in label, Unsorted, with no rights, picked by no mission; the sorting page says
  Unsorted where it said "no label", type by type. A rule may send what it matches to Unsorted.
- **Every label stores its type; upgrade through v2.0.0-alpha.52 first.** Migration 0073 rebuilds
  `labels`: root is stored as `root`, "open" is gone, the type is required, one Unsorted label per
  account and type. It stops, applying nothing, on a store whose labels the start of
  v2.0.0-alpha.52 did not type; `migrate-labels` refuses a store past it. `model-check.mjs`
  counts what 0073 would stop on (handbook gateway-release-and-migration).
- **A rule into Unsorted points at the Unsorted label of its type.** Migration 0074 makes every
  rule's label required: a rule "into no label" now points at Unsorted, copied once per other type
  on an account with two; on such an account the sorting page offers one Unsorted per type. It
  stops, dropping nothing, on a rule in no label on an account with no resource and no label
  (`model-check.mjs` on v2.0.0-alpha.52 counts them). `migration-dry-run.mjs` reports 0073 and 0074.
- **A mission lasts until it is revoked.** A mission has no end date any more: migration 0075
  turns the missions that had ended into revoked ones, closed at their end, and keeps only active
  and revoked. `mission-inactive` becomes `mission-revoked`; the end dates, `extend-expiry` and
  `outlives-calling-mission` are gone from the store, the pages and the `vaubaan` tools. A call
  through a revoked account is refused like a resource outside the mission; `account-revoked`
  stays a loss cause, an audit act and a connect error. Migration 0076 rewrites the stored codes.
- **A refused call raises at most one request, of five sorts.** Sort this resource, add this
  label, grant this action, reset the counter, approve this call: the sort follows from the
  failed condition, and the refusal carries `request_id` and `request_url`. An open request of the
  same mission, sort and subject is reused; at most ten new ones of the first three sorts per
  mission per rolling 24 hours. Any user of the account answers; a yes is that user's own edit of
  the account's sorting. Migration 0077 converts the stored requests (claims, approval and label
  requests), closes the one-call permission requests, deletes the account requests and drops the
  permission-refusal tables (ADR a-refused-call-raises-one-request-of-five-sorts).
- **A label of an account outside the mission is asked for by calling on its resource.** When
  exactly one account of the tool's service holds the cited resource in a user label, the refusal
  raises "add this label" on that account without naming it; a yes by a user of that account who
  reaches the mission brings the label and its account. An edit that makes an add-label moot
  closes it as "no longer needed".
- **Five refusals, one per failed condition.** `resource-unsorted`, `label-not-in-mission`,
  `action-not-granted`, `limit-reached`, `approval-required`, each with its request and a
  `doc_url`; an instance's own resource is `call-declined`. `risk-not-accepted`,
  `budget-exhausted`, `resource-not-in-mission`, `claim_url` and `approval_url` are no longer on
  the wire. The plugin's rate ceiling is judged first, per account whatever the mission, and
  counts nothing; the per-mission rate window leaves the label's rights. Migration 0079 rewrites
  the stored codes and drops `label_rights.rate_limit` and `rate_window_seconds`.

### Removed

- **Placement at first sight.** A resource lands where the rules put it, in Unsorted when none
  does; "sort this resource", raised at a refused call, is the one way to ask. Migration 0078
  turns every held resource into an exact rule into its account's Unsorted label of its type, at
  the top of the rules, and drops `resource_holds` and the rule's "new ones" choice. It stops,
  applying nothing, on a hold whose type has no Unsorted label; the dry run names the account
  before (handbook gateway-release-and-migration).
- **The one-call permission and the older request tools.** `vaubaan__request_permission`,
  `vaubaan__request_account`, `vaubaan__request_status` and `vaubaan__wait_for_request` are gone,
  with account asks and their pages: `vaubaan__request` and the requests a refusal raises replace
  them.

### Fixed

- **The Intel Mac app's disk image is retried once.** On macos-15-intel the bundler ended every
  release since 2.0.0-alpha.51 with "hdiutil: detach: timeout for DiskArbitration expired", and the
  release attached no app at all. The build turns Spotlight indexing off and, on a first failure,
  force-detaches what the bundler left and runs it once more (handbook desktop-app).

## [2.0.0-alpha.53] - 2026-12-19

### Added

- **The migration dry run reads the plugins at start.** After the migrations, for each service
  the copy holds accounts for, it shows the plugin version the new image's start would take
  (installed, pinned, compiled or the catalog version the release pins) and whether it loads,
  read offline; a service the start would set aside makes the run STOPPED (handbook
  migration-dry-run).

### Fixed

- **Meta Ads plugin 1.0.2: `create_campaign` creates campaigns again.** Since Graph API v24 Meta
  refuses a campaign without a budget of its own unless it says whether its ad sets share their
  budget (400, subcode 4834011); every creation failed. The plugin now always sends
  `is_adset_budget_sharing_enabled`, off by default; the agent may turn it on with the new
  optional argument of the same name.
- **A plugin version the gateway refuses sets its service aside; the start goes on.** An
  installed version whose SDK range fits but whose definition this gateway's SDK refuses
  (Brevo 1.0.0 under 2.0.0-alpha.52) stopped the start. It is now handled like an outgrown one:
  replaced at the start by the catalog version the release knows, else its accounts say why
  (the SDK's first complaint) on their page and on Now, and calls through them are refused
  with that sentence. A pin so refused is left out the same way, and so is a version the start
  installs for its accounts and then refuses (handbook plugin-loading).

## [2.0.0-alpha.52] - 2026-12-18

### Added

- **`migration-dry-run.mjs`, a release's migrations rehearsed on a copy.** Run with the new
  image on a copy of a gateway's store, it applies the pending migrations to a private copy one
  at a time, prints each one's counts just before and after it, numbers only, and ends on "may go on" or
  "STOPPED" (exit 65) when a migration fails or would widen an access (handbook
  migration-dry-run).
- **A migration may rebuild a table others reference.** A file that declares
  `-- migrate: foreign-keys-off` runs with foreign keys off and commits only when every reference
  still resolves (ADR migrations-rebuild-referenced-tables-with-foreign-keys-off).
- **`model-check.mjs`, a read-only count of a store.** Run on a copy of a gateway's store, it
  prints only numbers: the old tables still holding rows, accounts no active person holds,
  groups, labels without a resource type, the holders one-call approvals name, missions that
  expire, open requests and tokens by sort. It applies no migration and writes nothing; a table
  the store does not have reads "absent" (handbook model-check).

### Changed

- **Base image Node 26.15.1** (`node:26.15.1-bookworm-slim`, multi-architecture digest), for the
  gateway, the desktop app's bundled Node and the OAuth broker (the broker ships it in its own
  release).

- **Meta Ads plugin 1.0.1: the token guide introduces the app before the token.** Meta generates a
  system user token only for an app of the business given to that system user; the guide never
  said so. It now says what to click: open the business's apps and use the one whose dashboard
  shows the use case Create & manage ads with Marketing API (or create one with it), check that
  the use case has ads_read and ads_management and that Require App Secret is off, assign the app
  to the system user with Manage app beside the ad accounts, then generate the token in Meta's
  order: Select app, Token expiration (Never), Permissions. Its documentation link opens Meta's
  page on generating system user tokens.
- **A platform mission changes only the missions it prepared.** `vaubaan__rename_mission`,
  `vaubaan__edit_mission` and `vaubaan__revoke_mission` refuse, with
  `mission-not-issued-here`, a mission the calling mission did not issue: the person's own, a
  sibling platform mission, another mission's, as `vaubaan__rotate_mission_token` already did.
  An edit never sets a prepared mission's end past the calling mission's
  (`outlives-calling-mission`, as at issuance).
- **Stopping a mission may stop what it prepared.** "Stop this mission" on the page of a mission
  that prepared missions offers to stop them too, naming how many are not stopped yet; each one
  stopped this way leaves its own `mission-revoked` entry naming the mission it was stopped
  with (`revoked_with`). `POST /api/missions/<id>/revoke` takes `{ "prepared": true }`.
- **A limit reached is answered by a reset, a new end or a refusal.** "Give back some calls"
  (`extend-quota`) is gone from the request page and from `POST /api/requests/<id>/decide`;
  "Reset the counter" gives back what the mission used on that permission in the period.
  Answers given before stay in the request's history and the audit.
- **An account has users, all equals; owners, shares and transfer are gone.** Every user of an
  account reconnects, disconnects, renames and sorts it, adds a user by
  email from its page (Users), removes one or leaves; the last active user cannot leave or be
  removed. Groups give nothing on an account any more: they name administrators and teams.
  Migration 0070 makes each account's owner, the members of its owner group and whoever an
  active share reached (directly or through a group) its users, unfolds the groups named as
  validators into their members, and drops `shares` and the status `unowned`; its dry run
  (`migration-dry-run.mjs`) counts the pairs before and after and stops when they differ. A
  deactivated user stays listed but counts as none; an account with no active user left is
  "without user": its calls are refused `account-unavailable` (status `without-user`, `users`
  instead of `owner`) and an administrator gives it a user from the admin page. ADR
  an-account-has-users-all-equals-and-without-user-is-derived; the ADR on shares is removed.
- **Breaking: a mission is reached through its accounts; members are gone and a token is a
  name.** Whoever is an active user of every account a mission holds sees it, edits it, makes,
  replaces and revokes its keys, and stops it; its creator is information only. Nobody is added
  to a mission any more: "Add teammate", the members list, "Leave", `/members` and
  `tokens/mine` are gone. The Missions page lists, greyed after the missions you reach, the
  "Missions you cannot reach": the ones on an account of yours that hold another you are not a
  user of, each naming the accounts you miss; their page reads "not found". A key is a name and
  a mission, with an optional expiry: "Add keys" makes one under a new name, and a key keeps
  working when the person who made it leaves the account or is deactivated. Migration 0071 turns
  each member's key into the named key "key of <email>", which keeps working, renames the
  holders of one-call yeses and requests to those names, drops `mission_members`, and revokes the
  active keys of a mission nobody reaches any more. No mission is ever `orphaned` any more: a
  person removed, deactivated or gone at the identity provider touches no mission; only a
  disconnected account takes its part from a mission, for good (`account-revoked`, final). The
  close-orphaned button of the account page, the "mission orphaned" notification and the
  `mission-orphaned` / `mission-restored` entries for new acts are gone (old entries still read).
  A platform management mission acts for the one user of its Vaubaan account, never for its
  creator: with that person deactivated its calls are refused `account-unavailable`. ADRs
  a-mission-is-reached-through-its-accounts-and-a-token-is-a-name and
  a-lost-account-is-lost-for-its-part-of-a-mission (which replaces
  orphaned-missions-are-derived-and-lost-per-account).
- **A bell per account and user replaces the validators.** Every user of an account answers its
  requests, rung or not; a request rings the users whose bell is on. Each user switches their own
  bell on the account page (Who is rung) or `PUT /api/accounts/<id>/bells`, and may turn anyone's
  on; the last bell on cannot be turned off, and when its user leaves, is removed or is
  deactivated, every remaining user's turns on. `PUT /api/accounts/<id>/validators` and the "Who
  answers requests" form are gone, and a refused request page no longer says who answered.
  Migration 0072 lights the bell of everyone notified before it (the validators named who are
  still users, or every user when none is) and drops `account_validators`; its dry run counts
  the users rung before and after and stops when they differ or an account is left silent. The
  dry run now counts each migration's report just around its own migration. ADR
  a-bell-per-account-and-user-rings-any-user-answers.
- **A label holds one resource type.** On an account with two (Brevo's domains and lists,
  Resend's domains and segments, a GitHub organisation's secrets and variables, Outlook's
  mailboxes and calendars), a label is saved only with its type, and a rule catches only
  resources of its label's type: `name = *` into "domains" catches every domain and no list,
  on the page, in the preview and at a call. At the first start, a label saved before without a
  type gets the one its rules can catch; one whose rules can catch both is split in two
  ("all" and "all (lists)"), with the same rules, rights, counters and missions, so no mission
  loses or gains a call. Brevo 1.1.0, Resend 1.1.0 and GitHub organisation 1.1.0 name the type
  of each label their presets write.
- **An account's resources are read type by type.** On an account with two resource types, its
  page lists them in two parts titled with their counts ("2 domains", "3 lists"), and the
  preview of a rule edit names each moving resource's type ("weekly (list) moves into lists").

### Removed

- **`mission_label_counters`** (migration 0069): created by 0057, never read; a mission's counts
  are in `mission_log_counters`.

### Fixed

- **A label split in two at the start keeps what its missions used.** Each twin now counts the
  calls a mission already made through the label in the current period, so its remaining limit
  is the same as before the split; the twin started from zero.
- **The Activity's "Where" reads the whole path of a call on a level beside another.** A call
  on a Brevo list showed no path, and one on a GitHub organisation variable stopped at the
  store: the path ended at the first level the call did not name.
- **The type chosen for a label in the rules editor is saved.** The server dropped it from
  the edit, and opening a label at a trust level wiped every label's type on the account.

- **Gmail: the labels treated as sensitive can be set again.** The classifier read
  `sensitive_labels` from the mailbox, which nothing could fill since the v5 rewrite, so
  "Read mail under a Gmail label you marked sensitive" never applied. It is now the Gmail
  account's setting "Gmail labels treated as sensitive" (names of labels in your Gmail,
  comma-separated; sub-labels count), read at each call. Migration 0068 moves a list a store
  still held on the mailbox into the setting, unless the owner already saved one. The catalog
  texts say "Gmail label" (catalog 13). A structural test now fails when a plugin reads a
  metadata key that is neither an account setting nor written by its discovery.
- **Supabase 7.0.1**: the classifier no longer reads `is_default` on a branch resource, which
  discovery never writes (a default branch is the project itself, never a resource); the new
  check found it. A delete or reset of a default branch is still refused by the live listing.
- **Fly 1.0.1: "Images machines may run" accepts its own default.** The field refused a space
  after a comma (`ghcr.io/vaubaan/gateway, registry.fly.io/vbn-images`), the way its default is
  written, though each entry is trimmed when read. Spaces around the commas are now accepted, and
  the browser checks the same expression as the gateway (it ignored the old one, invalid with
  the `v` flag it compiles input patterns with).

- **The logs say why an account did not refresh.** Every account a scheduled run refreshed
  logs `account refreshed` (its id, service, whether it worked and what changed). An account
  connected a way its plugin no longer offers logs `resource discovery skipped: …` once, then
  leaves the automatic refresh until it is reconnected: before, it failed silently at each
  back-off step. A failed SSH connection logs its stage, its network code and the plugin's
  sentence (SSH 3.0.1) instead of "the service call failed (Error)"; a stored key it
  cannot read says "the stored private key cannot be read (…)" on the account page.

### Plugin SDK

- **SDK 5.1.0**: `ServiceConnectionError` (and `isServiceConnectionError`), for a plugin whose
  own SSH connection (or other socket) fails before any answer: the gateway logs its stage, code
  and sentence.
- **SDK 5.1.0**: `PresetRule.level`, the resource type the label of a preset's rule holds;
  required where the grant holds two levels, refused elsewhere.
- **SDK 5.1.0**: `SampleCall.settings` (and `samplesOn`'s fourth argument) gives a sample the
  account's settings, as `labels` gives it the owner's labels. Gmail 4.1.0 declares
  `^5.1.0`: a gateway on SDK 5.0 refuses it, so it reaches the catalog with this release.

## [2.0.0-alpha.51] - 2026-12-16

### Highlights

- **A plugin declares its resource tree from root** (ADR
  `a-plugin-declares-its-resource-tree-from-root`). Every account has a built-in **root** label,
  named in the plugin's word ("the whole repository" on GitHub, "the team" on Vercel), and each
  permission decides at one level: root, or a level of the account's resources (a branch, a
  project). The built-in "account" label is now root, and "open" is folded into it.

### Plugin SDK

- **SDK 5.0 breaks the run-time contract.** `paths.root` (`{ word }`) and `level` on every
  macro-action are required, the fallback declares `levels`, and a permission may declare
  `carries_rights_of`. `gitRemote.pushRisk` may list several permissions. `noAccountDataTools`
  and the "open" label are gone. `assertLevelsMatchExamples(plugin)` proves the levels with the
  host's routing, and the catalog's publish runs it on every archive. A 5.0 gateway refuses
  every 4.x build by its range and replaces an installed one from the catalog at its start.
- **The 25 catalog plugins move to SDK 5.0**, published the same day: GitHub, Railway and
  Supabase 7.0.0; Gmail 4.0.0; Cloudflare DNS, Upstash Redis and Vercel 5.0.0; the others
  1.0.0. A 2.0.0-alpha.50 gateway refuses them by their range: update it the same day.

### Changed

- **Each level decides what happens at its level.** A call naming no resource is judged by
  root's rights, and a call naming a resource by the rights of the labels holding it, at the
  permission's level. An account's page and a mission's card show a card per level.
- **The start carries old rights to their new level** (migration 0067 and two steps run at
  every start). "open" is folded into root, the wider of the two rights kept. A right now
  deciding at root is copied there from the owners' labels, and the missions picking those
  labels pick root. A permission split from another gets the same rights. Nothing a mission
  could do is narrowed; what is widened is reported in the start log and in
  `resource-tree-<time>.txt` beside the store.
- **A label with nothing to allow is left unticked in a new mission**: "nothing to allow here"
  (Stripe's root, before its owners sort its resources), with no "Details". A mission whose
  every account reaches nothing is refused: "This mission reaches nothing: add an account with
  a label that allows something."
- **The same words on the account page and the mission**: "ask first", and "1 of 1 group".
- **Outlook**: a calendar stored before this release keeps the account's zones.

### Upgrade notes

- **Read the dry run before the deploy.** From the new image, on a copy of the store:
  `vaubaan-entrypoint node apps/gateway/resource-tree.mjs --db /data/store-copy.sqlite`. It
  never writes the given file, and its report (`resource-tree-dry-run-<time>.txt` beside the
  copy) lists every mission widened and why. The handbook `labels-migration` says how to read it.
- **A store from before 2.0.0-alpha.48 goes through 2.0.0-alpha.50 first**, with the labels move
  run there, then to this release.
- **Update the gateway the same day as the catalog**: an alpha.50 gateway can no longer install
  a catalog plugin (all are SDK 5.0 builds); its connected accounts keep working.
- After the start, read the `resource-tree-<time>.txt` report: a widening there is the account
  owners' to tighten on the account page.

## [2.0.0-alpha.50] - 2026-12-15

### Changed

- **A label's rights read the same on the account and on the mission.** One component draws
  them: a row per group of actions, folded or opened with a chevron, its summary ("7 free ·
  2 ask") and what it covers. On the account's page each row has a tick and three presets,
  Careful, Trusting and Autonomous, that fill its permissions; opened, each permission has its
  behaviour and limit per period, and a row changed by hand reads "custom" with no preset lit
  (there is no Custom button any more). The mission's "Details" draws the same rows read-only,
  with only what the label grants.
- **The built-in "account" and "open" labels show only what their calls can reach.** "account"
  lists the permissions a call naming no resource can use (listing, reading the account,
  account-wide tools), "open" the tools that touch no account data; a preset fills only those.
  Derived from each plugin's catalog and examples, with no catalog change. On GitHub, one
  repository per account, "account" reads **"whole repository"**; its key and rules are
  unchanged.
- **Only active missions count where a label's change reaches.** "Picked by", the save bar's
  list of the missions a change reaches and the audit's `missions_reached` leave revoked and
  expired missions out.

## [2.0.0-alpha.49] - 2026-12-15

### Changed

- **An account's page holds its labels, their rights and the missions using it: no separate
  rules page.** `/accounts/<id>` opens on one table of labels in the order of the rules that
  fill them (no rule number), each with its rule read by what it tests, what it holds now and
  the missions that pick it, edited in place; "+ New label and rule", "Reorder rules", the
  resources in no label and one put in a label by hand sit under it. Then a card per label
  that folds: a row per group of actions with a tick and Careful, Trusting, Autonomous or
  Custom, Custom opening the group's permissions in place (behaviour, limit per period), and
  "Set every row to". Then the missions, each with its labels and what they hold, then access
  and credential. A bar that stays in view counts the changes, names the missions they reach,
  and saves or discards them. `/accounts/<id>/labels` is gone: connecting an account lands on
  `/accounts/<id>?connect=labels`, and a rule asking about a new resource notifies with
  `/accounts/<id>#labels`.
- **The mission editor only picks labels.** Each label reads what it holds and how many
  actions run freely or ask first; "Details" lists, read-only, every action the label grants,
  a group at a time folded with its summary, each with its behaviour and limit, and links to
  the account page where they are set. No select of either screen spans the page width.

## [2.0.0-alpha.48] - 2026-12-15

### Added

- **The start can run the labels migration itself, before the first request.** With
  `VAUBAAN_MIGRATE_LABELS=run` (`store.migrate_labels`), a gateway's start runs the
  `migrate-labels` run once, after the schema migrations and before it serves: the same check,
  the same `pre-labels-…` copy, the report in the start log and in `labels-migration-…txt`
  beside the store. No mission call is ever read against an empty labels model. When the check
  stops, nothing is written and the start fails; once a run is recorded the variable does
  nothing. `backup.mjs`, `reseal.mjs`, `restore.mjs` and `migrate-labels.mjs` never run it
  (handbook labels-migration, "Procedure").

- **A mission key can expire.** Replacing one's own key, adding a machine key or replacing one
  takes an optional expiry (none by default; a first key and the creator's rotation take none);
  from that instant the key is refused at the MCP door and the git door with a sentence naming
  when it expired, and the mission page lists each key's expiry. Every key made before keeps no
  expiry and is never refused for it.
- **The rules page suggests a name for the catch-all label "unlabelled".** When the migration's
  catch-all holds rights, the rules page offers a name made from what it holds (its single
  resource, else the account, else `all-<resources>`); only an owner's save renames it.

- **Stripe 0.9.0: coupons limited to products, a date or a number of uses** (intent
  give-my-agent-my-product-services, "Create a coupon limited to products, a date or a number of
  uses"). `stripe__create_coupon` takes `applies_to` (`{ products: [prod_…] }`), `redeem_by` and
  `max_redemptions`, still under `catalog-write` on the coupon alone; a malformed value is
  refused. `stripe__create_coupon`, `stripe__retrieve_coupon` and `stripe__list_coupons` answer
  each coupon with its `applies_to`, so an agent can check a coupon's restriction.

### Changed

- **A co-owner through a share opens the account's page.** They reach its rules, refresh it,
  name its resources, rename it, change its settings and check it from a mission, as its owner
  does. Disconnecting, transferring and reconnecting stay with the account's owner (or its
  owning team): a co-owner neither sees them nor reaches them.
- **A label's rights read per macro-action in issuance.** On the mission form and the mission
  page, each label reads one line per macro-action: the trust level its owners gave it
  (Careful, Trusting, Autonomous) or "set by hand", and what asks first, each such action a
  link to its entry in the Reference; the rights end on "Details", to the service's
  macro-actions. `vaubaan__list_my_accounts` and `vaubaan__list_my_missions` give an agent the same, as
  `actions` on each label.
- **"No label" opens the rule that catches it; a resource is put in a label by hand.** The rules
  page's "no label" count carries a button that opens a new rule, and each resource a "Put in…"
  that writes a rule for that name alone on top of the list; the preview shows the move.
- **A rule decides what becomes of a resource it matches later: auto, never, or ask a validator.**
  The choice is read once, when the resource first appears (a discovery or a mission's creating
  call). "Never" keeps it in "no label"; "ask a validator" keeps it there and asks the account's
  validators "Put X in Y?" in the Requests badge, "Waiting for you" and Now, answered on the rules
  page and audited with the validator. A call on a held resource is refused with a sentence that
  names the rule and says whether a validator was asked. Putting the resource in a label by hand
  releases it. Rules moved from the old model all stay "auto".
- **A pull request into a branch needs that branch's label too.** Opening a pull request from
  `feat/x` into `main` is decided on both branches' labels, and a refusal names the one the
  mission lacks (SDK `PathLevel.alsoNamedBy`). The labels migration keeps every mission that
  opened pull requests into a base doing so, and lists each widening in its report.
- **Gmail's correspondent labels have their own section on the account page.** They were edited
  under the rules; they are never granted nor a rule, so they move to a "Correspondents" section
  of the account page, which the page a Gmail account opens on once connected names with a link. The old
  label editor and `/api/accounts/<id>/labels` are gone (`/api/accounts/<id>/correspondents`
  replaces them for Gmail).
- **The labels migration's report names every right it raised.** A mission whose label now grants
  an action more freely than the mission had it (automatic instead of asked, a higher quota)
  reads one line per raise, to tighten by hand. A service label read at discovery becomes a rule
  on the field the gateway reads (Supabase `type`, Stripe `mode`), or else lists its resources by
  identifier, so a migrated mission's earlier calls keep passing.
- **SDK 4.0: plugin suggestions are gone, and a gateway loads only 4.x plugins.** `paths.suggest`
  is removed (a plugin's starting rules are its presets); `definePlugin` refuses it, and the
  labels page no longer has suggestion rows. A 4.0 gateway refuses every plugin built on SDK 3.x
  and replaces an installed one from the catalog at its first start; a 3.x gateway refuses 4.x
  builds. Every plugin is bumped (unpublished until the release after Lot 8), and
  `@vaubaan/plugin-cli` 0.6.0. A plugin refused by `definePlugin` now names its issues in the
  gateway's load error. GitHub branches and GitHub organisation secrets no longer carry the
  `protected` and `wide` marks only the suggestions read.
- **Railway production gets a label of its own.** A Railway account lists each environment of its
  projects (`api/production`, `api/staging`), and its rules sort them by the `environment` field:
  the preset puts `production` in "prod" and the rest in "dev". A deploy is decided on the label
  of the environment it names; a call naming a project but no environment goes to "account". An
  account connected before lists its environments at its next discovery.
- **Outlook calendars are sorted like Google calendars.** An Outlook account lists its calendars
  beside the mailbox; a call on the default calendar is decided on that calendar's label.
- **Miro says where a board lands.** A board refused names the label model: it lands where the
  account's rules place it, one the mission created included.
- **A Gmail mailbox decides on its own label.** On an account holding one resource (a Gmail
  mailbox), a call that names none is decided on that resource's label, and "account" is no
  longer shown on the rules page, in the mission form or in a request. An account that holds a
  second resource follows the usual rule again.
- **"Open" holds the tools that touch no data of the account, and a mission picks it.** Fly's
  list of regions, Miro's format guide and Vercel's documentation search go to the built-in
  "open" label when they name nothing; a call naming a resource is still decided on that
  resource's label. "Open" grants nothing until an owner opens it, and a mission picks it like
  any label, ticked by default: the creator may untick it, and a mission issued before holds it
  wherever it holds a label of the account. A plugin marking a tool that writes is refused.
- **The `level` rule field catches by the level discovery gives each resource.** Brevo, Resend
  and GitHub organisation accounts list each resource at its level (domain or list, domain or
  segment, secret or variable), so `level` = list catches lists only, on the rules page and at
  the call, and Brevo's "Domains apart from lists" preset is offered. A typed field (Supabase
  `type`, Stripe `mode`) is read where its plugin declares it; an account's resources get their
  level at their next discovery.
- **The docs and the agents' reference speak of labels.** The public docs (permissions,
  accounts, missions, platform management, the call's path, the glossary, the first checks) say
  that an account's owners sort its resources into labels and give each label its rights, and
  that a mission picks labels. `/agent-bootstrap.md` and the setup kit tell an agent refused
  `resource-not-in-mission` to ask for the label when the refusal carries a `refusal_id`, and
  name `vaubaan__request_account`; the refusal's hint says a created resource lands where the
  account's rules place it.
- **A limit reached says where it is changed for good.** The claim page no longer links to the
  mission's limits, which the mission no longer has: it says that an owner changes the label's
  rights on the account's rules page.
- **An account with no rule opens on its plugin's presets.** Connecting a GitHub account
  offers "Production: main and release branches; the rest in development", none picked;
  picking it fills the rules and their labels, and the page reads back what each rule catches
  before anything is saved. After saving they are ordinary rules, edited in place, and the
  labels a preset creates allow nothing until an owner opens their rights.
- **Each label's rights, on the account's rules page.** Every label, "account" and "open"
  included, opens at a trust level (Careful, Trusting, Autonomous) for all its actions or one,
  then line by line: runs freely or asks first, a quota, its period. Vercel's production
  deploys and env-var writes are lines of their own, first, apart from preview's: at Trusting,
  preview runs freely while production still asks. The platform management mission's form says
  in one line when the Vaubaan account's "account" label allows nothing yet, and opens it at
  Careful on the owner's click; a label that already has rights is never opened from there.
  Saved and audited with the rules; each edit's audit entry names the missions it reached
  (those picking a label whose resources moved, whose rights changed, or which went).
- **An account's rules, edited in place.** The account's "Rules and labels" page opens on its
  ordered rules: the count of resources in no label, each rule read back as a sentence with
  what it catches, a rule earlier ones shadow flagged, each resource with the rule that caught
  it. A rule is edited, moved or removed in place and a label renamed in place; before saving,
  the page reads back which resources move into or out of each label and which missions that
  reaches. A rename or an edit keeps the label, so every mission picking it keeps it; only a
  label left out asks to be taken out of its missions. The save applies on the preview it was
  read on: when another owner saved in between, nothing is written and the page asks to reload.
  Every owner of the account may, a co-owner through a share included; each save is in the
  audit (`account-sorting-changed`). `GET /api/accounts/<id>/sorting`, `POST …/sorting/preview`
  and `PUT …/sorting` are the same doors for a script. Connecting an account now lands on this
  page, in one step. The "Never in the same mission" rules and labels given by hand are gone
  from it.

- **One more label.** A call refused because its resource is in a label the mission does not
  pick carries a reference; the agent asks with it, and a validator of the account may add that
  label to the mission. The yes is judged exactly as the mission creator's own edit would be,
  and the mission's history shows it under the validator's name. A resource in no label, or one
  of the instance's own, carries no reference: the agent is told an owner sorts the first.

- **A request goes to the validators of the account it touches, not to the mission's
  creator** (spec §3.6). By default every owner of the account answers: the one who connected
  it, the members of the group that owns it, everyone it is shared with. The first yes or no
  settles the request. The owners may name some of them; an owner left out reads one sentence
  on the request page, and who answered once someone did. Each naming is in the audit. The
  inbox, the request pages and the agent's wait tool say so; an approval page no longer
  links to a per-mission permission switch that is gone.
- **One action for one call.** A validator answers a `risk-not-accepted` request with
  "Approve this call": the refused call, shown in clear, runs once when the agent sends it
  again exactly, from the same token holder; the label's rights are unchanged.
- **"Who answers requests" on the account page**, and `PUT /api/accounts/<id>/validators`
  (`{ "user_ids": [...] }` or `{ "all_owners": true }`): an owner ticks the owners who answer the
  account's requests, or gives them back to every owner.
- **The `vaubaan` plugin's tools speak labels.** `vaubaan__preview_policy` is now
  `vaubaan__preview_mission`. A draft is a name, an end and accounts each with the labels it
  picks (`labels` left out: every label of the account); `trust_levels`, `policy`,
  `everything_i_hold`, `resources` and `period` are refused. `list_my_accounts` shows each
  account's labels, what each holds and its rights, and the resources in no label;
  `get_catalog` with an account lists the labels granting each id (`granted_on`);
  `uncovered` is gone from every answer, since a mission carries no right of its own.
- **Each right reloads on its own period, and the catalog says when.** `GET /mcp/catalog`
  gives each budget line a `resets_at`, the end of that right's current period;
  `mission.period` is now the mission's anchor and never ends (`end: null`).
- **A mission's activity says what it created**, whether or not its labels reach it ("created a
  resource"); it is recorded on the account where the rules place it, never written into the
  mission.
- **A repository-wide GitHub call is decided on the label "account" alone** (risk model §7.4):
  a mission picking only "account" lists the branches, the issues or the workflows of the
  repository, charged to "account"; it no longer needs a label holding a branch.
- **The waiting list says when a request's right reloads again**: the period it reads is that
  right's own, not the mission's anchor, which never ends.
- **An item the service no longer lists is cleaned at the start once no mission names it**: a
  mission picks labels and names no item, so a branch deleted on GitHub leaves the account's
  list instead of staying as "no longer found".

### Security

- **A refused call's arguments, kept for its request, are re-sealed by a key rotation.** The
  refusal's sealed arguments are registered with the master-key re-seal, and a test fails on
  any sealed column of the schema the re-seal does not know, so the previous key can go
  without leaving a request unreadable.
- **A one-call approval no longer survives the removal of its right.** When an owner takes a
  right off a label, the unused approvals of every mission picking that label are cancelled in
  the same write, so a right removed and then put back asks again.
- **The store refuses a label right the catalog does not know or whose rate exceeds the
  catalog's ceiling**, and a mission with no account, whatever route writes them.
- **Deleting a label missions pick needs an owner's confirmation**, with the list of those
  missions; each mission changed gets a version authored by that owner.

### Removed

- **Labels given by hand and "never in the same mission" rules.** An item's label is where the
  account's rules put it: the account page's Label cell only reads it, and an item's settings no
  longer take a `label`. `POST /api/accounts/<id>/rules` and `DELETE …/rules/<ruleId>` are gone;
  a mission picks labels, so there is nothing left to keep apart.
- **The v4 importer** (operator's decision, 2026-12-13: no v4 organization is left to import).
  `import-v4.mjs` and its exporter `scripts/export-v4.mjs` are gone from the tree and the image,
  with the handbook import-from-v4, the account service's import paths (`importPastedKey`,
  `importSshKey`, the ed25519 key import) and the preview's assumed labels. A v4 account is
  reconnected by hand.

### Fixed

- **A plugin version activated without a restart offers its new permissions at once** (ADR
  plugins-activated-by-an-administrator-on-trial; handbook plugin-loading). The permission editor
  and the request page read the catalog the gateway had cached for the service before the swap:
  a permission request for a risk the new version added (Brevo 0.4.0's `brevo.read-templates`,
  Stripe 0.8.0's `read-webhook-endpoints`) read "not available on this mission" and could not be
  granted until the gateway restarted. The caches are now keyed by the catalog itself.

## [2.0.0-alpha.47] - 2026-12-13

### Added

- **An agent may ask for one more account of a service.** `vaubaan__request_account` takes a
  service id and a reason, never an account, and always answers "request sent": the agent
  learns nothing of what exists. The validators of that service's accounts the mission's
  creator can use read it in their inbox, pick one account and the label it joins with, and
  add it as the creator's own edit would, under their name in the mission's history; with no
  such account, nobody reads it. It shares the ten new requests per mission per day.

- **SDK 3.6.0: what a plugin declares for an account's ordered rules** (ADR
  each-label-carries-its-rights-a-mission-picks-labels; handbook plugin-sdk). Optional, read by no
  host yet: `paths.ruleFields` (fields a rule may read beyond name and identifier),
  `paths.presets` (common ways to sort an account; their labels start closed),
  `paths.singleResource` and `paths.nameWord`, and `noAccountDataTools` (tools for the built-in
  label "open"). Declared in this repository, not yet published: GitHub (main and release branches
  apart), Stripe (`mode`, live and test), Supabase (`type`, previews apart), Brevo, Resend and
  GitHub organisation (by level), Fly and Cloudflare DNS (by name), Gmail and vaubaan (one
  resource). The catalog publishes them with the switch to labels.
- **The labels model's tables, and the command that fills them by hand** (ADR
  each-label-carries-its-rights-a-mission-picks-labels; intent
  decide-once-what-an-agent-may-risk-on-my-account, "Read what the move to labels left open";
  handbook labels-migration). Migration 0057 adds `labels`, `label_rules`,
  `label_rule_conditions`, `label_rights`, `account_validators`, `mission_labels`,
  `mission_label_counters`, `label_migration_runs` and `mission_tokens.expires_at`, all empty
  and read by nothing yet: missions decide as before. `node apps/gateway/migrate-labels.mjs
[--dry-run]` fills them optimistically from today's labels, holdings and policy lines, checks
  that every line that passes today still passes, and prints per gateway what was left open. On Gmail
  and vaubaan, whose account holds one resource, that resource's label is named after it.
- **Stripe 0.8.0: coupons, promotion codes, webhook endpoints and tax-inclusive prices** (intent
  give-my-agent-my-product-services, "Let my agent change my Stripe catalog and webhooks, in test
  and live"; catalog 10). `stripe__create_price` takes `tax_behavior` (inclusive, exclusive,
  unspecified), `lookup_key` and `transfer_lookup_key` (which also writes the price losing the
  key). New tools: `stripe__list_coupons`, `stripe__retrieve_coupon`, `stripe__update_coupon`
  (name, metadata), `stripe__list_promotion_codes`, `stripe__update_promotion_code` (active,
  metadata), `stripe__list_webhook_endpoints`, `stripe__update_webhook_endpoint` (url,
  enabled_events, disabled, description, metadata). Coupons and codes ride on `read-catalog` and
  `catalog-write`; an endpoint update on `webhook-endpoint-write`, never the secret mint. One new
  risk, `stripe.read-webhook-endpoints` (macro-action Set up), which existing missions accept
  before the list runs; no answer of these tools carries a `whsec_` secret.
- **Brevo 0.4.0: transactional templates** (intent give-my-agent-my-product-services, "Write the
  transactional templates of a mission's sending domains"; spec brevo §2, §5–§7; catalog 3). New
  tools `brevo__list_templates`, `brevo__get_template`, `brevo__create_template`,
  `brevo__update_template`, rooted at the domain of the template's sender: the list answers only
  the mission domains' templates, get and update read the template first and decline one sent
  from another domain. New risks `brevo.read-templates` (macro-action Check) and
  `brevo.template-write` (new macro-action Write email templates); `read-domains` now matches
  `domain[*].R`, so a template read does not touch it. No tool sends a template.

## [2.0.0-alpha.46] - 2026-12-12

### Added

- **A label's pattern leaves names out with `!`** (intent scope-a-mission-with-my-own-labels,
  "Leave items out of a label by pattern"; ADR
  a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-12). `*, !main`
  gives the label to every branch but main, now and later; `!main` alone reads the same. The
  editor reads it back before saving, and a mission's reach and branches made since follow it, so
  "main never with not-main" keeps main apart from every other branch. Refused on Gmail's
  correspondents for now. The rule editor now warns when both labels are given to the same
  branches today (main by hand and `*`): such a rule refuses a mission naming them and lets one
  holding either label reach them.

### Changed

- **"Set every row to" on a mission's card** (intent let-my-agent-work-alone-on-a-mission, "Give
  every macro-action of a card one trust level at once"): the foot of a card with two rows or
  more offers it as soon as the card opens, and it sets every row to the level chosen, ticking
  the unticked ones. It read "Set every ticked row to" and waited for two ticked rows.

- **Deleting a label that missions hold takes it out of them** (intent
  scope-a-mission-with-my-own-labels, "Delete a label the missions hold"; ADR
  a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-12). It was
  refused with "a mission holds … change the mission before deleting the label". The labels page
  now lists the missions first, saying which of them then reach nothing on the account, and
  "Delete it and take it out of them" deletes the label and its rules. A card that also named
  branches keeps them; one that held only the label keeps its permissions and reads "holds no
  branch: choose branches or a label" until its mission is edited. Each mission changed gets a
  version, an edit by the person who deleted the label. A label Gmail permissions name is still
  refused until those missions change.

## [2.0.0-alpha.45] - 2026-12-12

### Added

- **The gateway logs every request it answers, and why one failed** (intent
  find-why-my-gateway-failed; ADR request-lines-from-nexts-own-spans; ADR
  provider-error-text-stays-with-the-agent, amendment 2026-12-11). One JSON line per request on
  stdout (`"component":"http","msg":"request"`: method, path without its query string, status,
  duration, route), read from the spans Next.js opens; one line per error no handler caught
  (`"msg":"request failed"`) with the error's stable `code` (`store.rule-broken`…) and its stack
  frames. An error the gateway words itself carries its message; any other keeps it withheld, as
  before. No header, cookie, query string or body is logged; every line is redacted. A log
  console no longer reads only `mE: [message withheld]`.

### Fixed

- **Saving an edit of a mission that already broke a rule answered 500** (intent
  scope-a-mission-with-my-own-labels, "Save an edit to a mission that already breaks a rule"; ADR
  mission-editable-after-issuance, amendment 2026-12-11). A mission holding what a rule added or an
  item relabelled since keeps apart, a permission no catalog knows any more or an item no longer
  found could not be saved at all: "Not saved: The gateway answered 500." The gateway now checks
  again only what the edit moves: an edit that leaves that account as it is saves, and the account
  stays refused at each call until its creator changes it. An edit that moves it into breaking a
  rule is refused with the rule's sentence on its card. A restore follows the same rule, and
  neither ever answers 500 for what the mission already held.

## [2.0.0-alpha.44] - 2026-12-10

### Added

- **GitHub plugin 6.6.0 pinned: an agent takes its pull request from draft to merged** (intent
  let-my-agent-carry-a-pull-request-to-its-merge; listed under 2.0.0-alpha.41, published by the
  catalog since). A new install gets 6.6.0 and its tool `github__update_pull_request`. An upgraded
  gateway keeps the GitHub plugin it has installed (6.5.0) until an administrator presses
  **Update to 6.6.0** on Administration › Plugins, as with Vercel 4.7.0.

### Changed

- **A new mission card starts on the unlabelled items for every service, not GitHub alone**
  (intent scope-a-mission-with-my-own-labels, "Reach every unlabelled item, now and later"; ADR
  a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-10). Adding an
  account of any service that offers it ticks "Every unlabelled <item>, now and later" (or "Every
  <item>, now and later" while the account has no label of its own) in advance, on the account's
  first card of the mission: an account nobody sorted has nothing to protect, and the creator
  unticks it to narrow. A second card of the same account starts with nothing ticked: its
  unlabelled items may take in the first card's, since a service label (Supabase's staging)
  leaves its items unlabelled.

- **A refused call tells the agent why, in the text it reads** (intent
  let-my-agent-work-alone-on-a-mission, "Tell my agent, in the text it reads, why a call was
  refused and what to do next"). MCP clients such as Claude Code show the model a JSON-RPC
  error's message and drop its `data`, so an agent saw only `Vaubaan refused the call:
risk-not-accepted`: no hint, no approval or claim URL, no `refusal_id` to ask for the
  permission. The message now reads `Vaubaan refused the call: <code>. <hint>`; the structured
  fields still travel in `data`.

### Fixed

- **The repair at the start and at each connect or reconnect never gives a mission a repository it
  did not name.** Since 2.0.0-alpha.42, on a GitHub account that names its repository, a mission
  card left only with items no longer found (the rows of the repositories an account connected
  before 2026-11-16 kept) was switched to the unlabelled branches of the account's repository,
  even when it had named another repository. Now it is switched only when it had named that
  repository (its row or one of its branches); a card that named only other repositories keeps
  them, listed as no longer found, reaches nothing, and reads "holds only branches no longer
  found: choose branches or a label". Its owner decides.
- **2.0.0-alpha.41's list of changes, corrected**: Vercel 4.8.0 is a catalog release, not part
  of the gateway: until the catalog publishes it, Vercel lists its tools as before on a key scoped
  to one project. GitHub 6.6.0 is pinned by this release (Added), Supabase 6.9.0 since
  2.0.0-alpha.41; an upgraded gateway keeps its installed version of each until an administrator
  presses Update. The unlabelled items are ticked
  in advance for every service since this release (Changed), not GitHub alone.

### Upgrade notes

- **The one manual step: reconnect each GitHub account connected before 2026-11-16.** Such an
  account names no repository, so it is not served: every call of its missions is refused, and
  its page reads "The last check failed: this GitHub account was connected before an account
  named its one repository…". Only one of its owners can fix it, not an administrator: on
  Accounts, open the account, press **Reconnect**, fill in **Repository** (`owner/name`) once,
  leave the token blank (the stored one is checked again; a token typed replaces it) and press
  **Reconnect**. A mission that named that repository is then repaired with no edit: it holds the
  repository's unlabelled branches, now and later. A mission that named only other repositories
  of the old key is left as it was, reaching nothing, and its card reads "holds only branches no
  longer found: choose branches or a label"; its owner connects an account for that repository
  and chooses its branches in the mission (Edit), or removes the card. Catalog 6.5.0's sentence
  may end "then edits its missions to hold branches": no longer needed.
- **If this gateway ran 2.0.0-alpha.42 or 2.0.0-alpha.43**, its first start may have given a
  mission the branches of a repository it did not name (above). Nothing undoes it on its own. To
  find such a mission: the log line `items no longer found: cleaned` names each account
  repaired, with `holdings` (cards switched) and `removed` (rows deleted); a card switched reads,
  on the mission's page, "every unlabelled branch, now and later" (or "every branch") on a GitHub
  account whose repository the mission never named. Its owner edits the mission and picks the
  branches it should reach, or removes the card.

## [2.0.0-alpha.43] - 2026-12-10

### Changed

- **Reconnecting an account no longer asks for its token again** (intent
  change-an-account-setting-without-a-new-key, "Reconnect an account without typing again what
  has not changed"). On the Reconnect page of an account connected with a pasted key, each
  secret field says "A value is stored; leave blank to keep it." and may stay empty: the gateway
  checks the stored token again with the service and reconnects with it; a token typed replaces
  it. The fields that are not secret were already filled from the values the account was
  connected with; a field its plugin added later (a GitHub account connected before 2026-11-16
  has no Repository) stays empty and says "This account was connected before this field
  existed: fill it once."

## [2.0.0-alpha.42] - 2026-12-10

2.0.0-alpha.41 was tagged but never published (see Fixed): this release is the first to ship
its changes, listed under 2.0.0-alpha.41 in CHANGELOG.md.

### Fixed

- **A release tag publishes again.** The release workflow plans a release on a checkout with no
  package installed, and its planning script had come to need one (`semver`, since the catalog
  versions are checked against the release's SDK): the tag of 2.0.0-alpha.41 published nothing.
  The catalog check moved to a script of its own that only `release:prepare` loads, and a test
  holds the planning script to Node's own modules.

## [2.0.0-alpha.41] - 2026-12-10

### Added

- **The Mac app is downloaded from vaubaan.com** (intents "Install Vaubaan on my Mac" and
  "Download the Mac app from vaubaan.com", now implemented; website spec §2.1, §2.2, §2.4 bis).
  The home page's primary action is **Download for Mac**, beside **Try it**, with the released
  version and its stage, the Intel build one click away, Windows said not available yet and one
  `docker run` for Linux and Windows. `/download/mac` and `/download/mac-intel` are temporary
  redirects, built from `releases.json` like `/desktop/latest.json`, to the release's signed and
  notarized `Vaubaan-<version>-<arm64|x64>.dmg`. `/try` opens on the Mac app, and a new docs page,
  Install › On your computer, runs a local instance with one `docker run`. The README no longer
  says the Mac app is planned.
- **An agent takes its pull request from draft to merged** (intent
  let-my-agent-carry-a-pull-request-to-its-merge; GitHub plugin 6.6.0, catalog 24). New tool
  `github__update_pull_request`: the title, the body, the base branch, and the draft state —
  `draft: false` marks a draft ready for review, which GitHub requires before a merge;
  `draft: true` turns it back into a draft. Under `github.create-pr` ("Open or edit a pull
  request"), which a merge already touches: a mission that merges needs nothing more. Token
  permission: Pull requests (read-write), already asked.

- **A mission may hold an account's unlabelled items, now and later** (intent
  scope-a-mission-with-my-own-labels, "Reach every unlabelled item, now and later"; risk model
  §4.7; ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-10).
  A card holds "Every unlabelled branch, now and later": every item that carries none of the
  owner's labels at the granted level (service labels do not count), a branch pushed after the
  last discovery included when no pattern label of the owner matches it, through the github tools
  and the git remote alike. An item given a label of the owner leaves it from the next call. While
  the account has no label of its own the picker reads "Every branch, now and later · 53 today".
  Adding a GitHub account to a new mission ticks it in advance; the creator unticks it to narrow.
  No label is created. A draft or an agent names it `"label": "*unlabelled"`.
- **A plugin for one GitHub organization's Actions secrets and variables, `github-org` 0.1.0**
  (intent let-my-agent-build-and-debug-my-ci, "Keep my organization's Actions secrets and
  variables in order"; risk model §7.2bis; ADR github-projects-is-its-own-plugin, amendment
  2026-12-08). Not published in the catalog, by the operator's choice (2026-12-09): no gateway
  installs it. One account is one organization, opened with a fine-grained token (organization
  Secrets and Variables read and write, repository Metadata read; an owner may have to approve
  it, and the refusal at paste says where); a classic token is refused. A mission holds the
  organization's secrets and variables by name or by the owner's labels (`DEPLOY_*`); one made
  since the last discovery is held when a held label's pattern matches it. Eleven tools: list
  the secret names (never a value) and the variables, which repositories read each, set and
  delete them, and choose who reads them. `set_secret` seals the value with the organization's
  public key (libsodium-wrappers-sumo 0.8.4, as the GitHub plugin; masked in the approval view).
  Eight permissions in four verbs: Read; Secrets and Variables (set and delete, each "Repairable,
  at a price"); Reach, where naming the repositories that read a secret is apart from widening it
  to every (private) repository, and a variable's reach is "Worth a look". A new secret set with
  no reach reaches no repository and asks no reach permission. Not in the catalog until its
  first catalog release.

### Changed

- **The Supabase guide follows Supabase's "Generate token" screen** (Supabase plugin 6.9.0;
  intent connect-a-service-with-a-key-i-make-there, "Choose the preset the service offers instead
  of ticking its permissions"). The connect and Reconnect pages asked to choose Full access, then
  to check thirteen permissions one by one in a flat list Supabase's screen does not show. The
  step is gone: the permissions the tools use are listed folded, as what Full access covers, under
  Supabase's categories in its order (Project, Database, Application services, Infrastructure and
  delivery, Account and organization), in its words ("Read only", "Read and write"). The steps
  follow the screen (Expires in, Resource access, the preset, Review access), and the expiry step
  says why about 90 days rather than the 7 Supabase recommends. A service whose guide names no
  preset keeps its list to tick.

- **An agent is no longer shown a tool its account cannot run, and reads why a plugin declined
  a call** (intent let-my-agent-work-alone-on-a-mission, "Not be shown a tool the account cannot
  run" and "Read why a plugin declined my agent's call, and what to do next"; spec §4.1, ADR
  plugin-contract-and-credential-spec, amendment 2026-12-10). Two structured refusal codes:
  `tool-unavailable` (the way the account was connected cannot run the tool, the account reaches
  the gateway's hosting, or a way the plugin no longer offers; before the budget, nothing
  consumed; these were unstructured rejections) and `call-declined` (the plugin declined the call
  itself: its reason and a hint, the gateway's own when the plugin gives none; the credit stays
  counted). `tools/list` leaves out a tool none of the mission's accounts of its service runs.
  Agents that matched the text of a declined result read the error's `data` instead; a plugin
  built on SDK 3.3 or older is answered as before.
- **Plugin Vercel 4.8.0** (SDK 3.4): an account scoped to one project no longer lists the tools
  that need Vercel's MCP server; a call names the team account as the way. Needs this release.

- **Plugin Vercel 4.7.0**: on an account scoped to one project, `web_fetch_vercel_url` reads a
  page of a deployment of that project (intent let-my-agent-work-on-preview-branches, "Read a
  page of my Vercel project's preview with a key scoped to that project"). Vercel's MCP server
  refuses such a key, so the plugin checks that the URL is a deployment of the project and reads
  the page itself, with the project's "Protection Bypass for Automation" secret when previews are
  protected; the agent never sees the secret. A protected preview without that secret is refused
  with where the owner creates it at Vercel. Team accounts are unchanged.

- **The account page lists the items no longer found after the live ones**, without the reason
  the service gave before ("hidden from new missions: the key may only read it" came from rows a
  5.x key left). A card naming only such items reads "holds only branches no longer found: choose
  branches or a label", on the editor and the mission's page.
- **Giving a label to an item that missions reach as unlabelled says how many** ("2 missions
  reach this branch as unlabelled: a label of yours takes it out of them from the next call"), on
  the item's label form and on the labels page.
- **No sentence repeats the level's word**: "every branch, now and later", never "every
  all-branches branch".

- **A catalog plugin every published version of which an advisory withdrew is shown as
  unavailable** (intent install-a-plugin-on-my-gateway, "Install the newest catalog version my
  gateway can run"): the first-connection page and the Catalog page read "<Service>: every
  published version is withdrawn by an advisory (<id>); nothing can be installed.", with no
  button, and a first connection answers `withdrawn-by-advisory` without downloading anything.
  An advisory naming the version the release knows sets that floor aside: the newest version no
  advisory names and this gateway runs is taken, even an older one, else the plugin is withdrawn.
  An install or update asking for a version an advisory names is refused the same way, before
  any download: "<Service> <version> is withdrawn by an advisory (<id>); it cannot be installed."
- **A gateway installs the newest catalog version it can run** (intent
  install-a-plugin-on-my-gateway, "Install the newest catalog version my gateway can run"). The
  catalog's index lists each published version with the plugin SDK range it was built for; the
  first connection of a service, the Catalog page's Install and the Update offers take the newest
  listed version this gateway's SDK runs and no advisory names, never below the version the
  release knows. When none fits, nothing is downloaded and the person reads "<Service> <version>
  needs a newer gateway: update to <release>." (or that no released gateway runs it yet, naming
  the SDK range). Without the index, only the version the release knows is offered: the versions
  feed's plugin versions no longer name an update. A start still installs the version the release
  knows, without reading the index.
- **The versions feed names the plugin SDK of the latest gateway** (`gateway.sdk`), and
  `npm run release:prepare` writes it and refuses a catalog version the release's own SDK cannot
  run, naming the plugin, its version, its range and the SDK.

- **A plugin version a gateway update replaced says so** (intent install-a-plugin-on-my-gateway,
  "Keep my services served when a gateway update outgrows an installed plugin"). On
  Administration › Plugins, an installed version the start replaced from the catalog reads
  "Built for an older plugin SDK (<range>): replaced by <version> from the catalog at start."
  (or "Built before labels: …"), no longer the pin wording; one the catalog could not replace
  says why and that an administrator installs a version built for this gateway, from the catalog
  or as an upload. Pinned plugins keep their wording.
- **The audit entry of a replacement at start names the version it replaced**: `plugin-activated`
  by the start now carries `at: "start"` (was "first connection", also for a plugin restored at
  start because accounts need it) and `replaced: { version, digest }`.
- **A successful replacement no longer logs an error**: the old version's "no longer loads; it is
  left out" line is gone, only the `info` "replaced by <version> from the catalog" line remains;
  a version nothing replaces still logs at `error`.

### Fixed

- **A GitHub account connected before 2026-11-16 is no longer marked expired by its discovery**
  (handbook accounts, "Accounts refresh themselves"). Since 2.0.0-alpha.40 the plugin refuses the
  discovery of an account that names no repository with its own sentence (`CredentialRefusal`);
  the gateway took it for a rejected key, tried a refresh a fine-grained token cannot have, and
  marked the account `expired` at the first start, every such account on every gateway. The
  discovery now records the plugin's sentence with no refresh and leaves the status alone: the
  account reads "connected before an account named its one repository… reconnect it from
  Accounts, naming the repository", as the 2.0.0-alpha.40 notes said.

### Upgrade notes

- **On a GitHub account connected before 2026-11-16, migration 0050 (2.0.0-alpha.40) cleared the
  items of the owner's hand-made repository labels**: the labels are kept, at the branch level,
  given to nothing. After reconnecting the account naming its repository, its owner gives them
  again (by hand, or pattern `*` for every branch) before editing its missions to hold branches.
  An account already marked expired by 2.0.0-alpha.40 stays so until that reconnect.
- **At every start and right after each connection, a GitHub account that names its repository
  is cleaned** (`accounts/unlabelled-at-start.ts`): its old repository row and its items no longer
  found go, and a mission holding left with no label naming none of what stays holds the account's
  unlabelled items instead. This repairs the missions of an account connected before 2026-11-16
  and reconnected naming its repository: they reach the branches again with no edit. An account
  that names no repository is left as it is until it is reconnected. A label made by hand (the
  dogfood's `*` label, or any `all-branches`) is left alone, with the missions that hold it; its
  owner may move them to the unlabelled items and delete it. Only a discovery that answered marks
  an item no longer found: a GitHub outage, a refused key or a timeout cleans nothing. A repair
  that fails is logged at `error` with the account and shown on Administration › Plugins ("Not
  repaired at this start"); the gateway tries again at its next start and at the account's
  reconnection. Migration 0054 adds the holding's flag.
- **Known limit**: the GitHub discovery reads at most 1,000 branches; on a repository with more,
  the branches past the first 1,000 count as no longer found and the start's cleaning removes them
  (a holding left empty holds the unlabelled items). The next GitHub plugin release makes such a
  discovery fail instead.

### Plugin SDK

- **3.5.0 — a preset that sets every permission, grouped by the service's categories** (intent
  connect-a-service-with-a-key-i-make-there, "Choose the preset the service offers instead of
  ticking its permissions"): optional `TokenGuide.preset`, `TokenGuide.accessWords` and
  `TokenPermission.category`, checked by `definePlugin` (a preset never beside
  `noPermissionChoice`, a category on every permission or none). A 3.5 build declares `^3.5.0`.

- **3.4.0 — tools a shape of the key cannot run, and declines the host can read** (ADR
  plugin-contract-and-credential-spec, amendment 2026-12-10): `CredentialAlternative.unavailableTools`,
  `alternativeOfFields`, `unavailableOnAccount`, `ExecutorRefusal`'s `{ hint }` and the `declined`
  mark of `refusalResult`. A 3.4 build declares `^3.4.0`.

## [2.0.0-alpha.40] - 2026-12-08

### Added

- **An agent re-runs, cancels and starts workflows** (GitHub plugin 6.1.0; intent
  let-my-agent-build-and-debug-my-ci; risk model §7.2bis). `run_workflow` starts a workflow with
  a `workflow_dispatch` trigger on a branch (the default branch when `ref` is omitted) with its
  inputs; `rerun_workflow_run` and `rerun_failed_jobs` re-run a run, all of it or its failed
  jobs; `cancel_workflow_run` cancels one. Three permissions (catalog 19):
  `github.workflow-start`, `github.workflow-rerun` (both re-runs), `github.workflow-cancel`, each
  "Repairable, at a price", in a new verb **Run CI** beside Read, Search, Propose, Ship and
  Administer: it asks first under Careful and Trusting and runs freely under Autonomous. No
  mission changes: Run CI is unticked until its creator ticks it. Each act must hit a branch the
  mission holds: a start the branch it names, a re-run or a cancel the run's branch, which the
  agent names (`branch`, the run's `head_branch`) and the plugin checks against the run before
  acting. The tools `dispatch_workflow`, `cancel_workflow_run` and `rerun_workflow_run` are no
  longer refused by name.
- **The GitHub token asks Actions in read and write** (was read). The connect guide's link opens
  the new token with it. **Operators: add Actions: Read and write to the token of each existing
  GitHub account** (GitHub › Settings › Developer settings › Fine-grained tokens › the token ›
  Edit; the same token keeps working, no reconnection). Until then every read keeps working and
  every start, re-run or cancel is refused by GitHub, the refusal naming the permission to add.
- **An agent fetches what a run produced** (GitHub plugin 6.2.0; intent
  let-my-agent-build-and-debug-my-ci; risk model §7.2bis). `list_run_artifacts` lists a run's
  artifacts (id, name, size, expiry); `read_artifact` reads one: the list of its files and, with
  `path`, the text of a file up to 256 KiB once uncompressed; a binary or larger file is named, not
  returned (the zip is read in memory, at most 32 MiB and 1000 entries, only the file asked
  inflated). Both are reads under Read (`github.read-code`) on the run's branch, which the mission
  must hold: the agent names it (`branch`) and the plugin checks it against the run before
  answering. `delete_artifact` is a permission of its own (catalog 20), `github.artifact-delete`,
  "Repairable, at a price" (a re-run makes the artifacts again), in Run CI: asked first under
  Careful and Trusting, free under Autonomous. Listing and reading need Actions read; deleting needs Actions write, which the token
  asks since 6.1.0.
- **An agent follows deployments and the environments they wait on** (GitHub plugin 6.3.0;
  intent let-my-agent-build-and-debug-my-ci; risk model §7.2bis, §7.4). `list_deployments`
  (filtered by environment or ref, never a payload), `list_deployment_statuses`,
  `list_environments` (required reviewers, wait timer, which branches may deploy) and
  `list_pending_deployments` (what a run waits on, and whether the key can approve each) are
  reads under Read (`github.read-meta`), repository-wide; a `ref` filter narrows the listing and
  is not checked as a held branch. `review_pending_deployments` approves or rejects a run waiting
  on one environment's review: a permission of its own (catalog 21), `github.deployment-review`,
  "Repairable, at a price", in Run CI. It acts on the run's branch, which the agent names and the
  plugin checks against the run, and goes ahead only when GitHub says the key's owner can approve
  that environment; otherwise it is declined naming it. The environment is in what the call
  touched, so the activity names it. No tool creates a deployment or a deployment status.
- **The GitHub token asks Deployments in read and write** (new). The connect guide's link opens the
  new token with it. **Operators: add Deployments: Read and write to the token of each existing
  GitHub account** (GitHub › Settings › Developer settings › Fine-grained tokens › the token ›
  Edit; the same token keeps working, no reconnection). Until then `list_deployments`,
  `list_deployment_statuses` and `review_pending_deployments` are refused by GitHub, the refusal
  naming the permission to add; every other tool, environments and pending deployments included
  (Actions read), keeps working.
- **An agent keeps the repository's secrets and variables in order** (GitHub plugin 6.4.0;
  intent let-my-agent-build-and-debug-my-ci; risk model §7.2bis, §7.4). `list_secrets` (names and
  dates, never a value: GitHub returns none), `list_variables` and `get_variable` are reads under
  Read (`github.read-meta`), repository-wide. `set_secret`, `delete_secret`, `set_variable`
  (created or updated) and `delete_variable` are each a permission of its own under Administer
  (catalog 22: `github.secret-write`, `github.secret-delete`, `github.variable-write`,
  `github.variable-delete`), "Repairable, at a price": asked first under Careful and Trusting.
  A secret's value is sealed with the repository's public key (libsodium's sealed box) before it
  leaves the gateway; it is in no answer, refusal, activity entry, log line, approval or
  permission request (an approval shows its fingerprint), only in the call's argument fingerprint
  (threat model A9). Repository level only: an environment's secrets and variables would need the
  Environments permission, which also edits its required reviewers.
- **The GitHub token asks Secrets and Variables in read and write** (new). The connect guide's link
  opens the new token with them. **Operators: add Secrets: Read and write and Variables: Read and
  write to the token of each existing GitHub account** (GitHub › Settings › Developer settings ›
  Fine-grained tokens › the token › Edit; the same token keeps working, no reconnection). Until
  then the seven secret and variable tools are refused by GitHub, the refusal naming the
  permission to add; every other tool keeps working.
- **An agent publishes a release with its files** (GitHub plugin 6.5.0; intent
  let-my-agent-build-and-debug-my-ci; risk model §7.4). `get_release_by_tag` and
  `get_latest_release` are reads under Read (`github.read-meta`), repository-wide.
  `update_release` edits the notes, the name and the prerelease flag, or publishes a draft
  (`draft: false`); `upload_release_asset` uploads a file (base64, at most 1 MiB once decoded,
  sent to `uploads.github.com`; a name the release already holds is refused in GitHub's words);
  `delete_release_asset` deletes one. Four permissions in Ship (catalog 23):
  `github.release-edit`, `github.release-publish` (a draft published, or a release that stops
  being a prerelease: it becomes public and the latest one), `github.release-asset-upload`,
  `github.release-asset-delete`, each "Repairable, at a price": asked first under Careful and
  Trusting. Each act declares the release's `target_commitish`, held to the rule of
  `create_release` (a branch the mission holds, or a full commit) and checked against the release
  before anything is sent. The token needs nothing new: Contents in read and write covers them.

### Changed

- **A long argument is cut on the approval page** (intent let-my-agent-work-alone-on-a-mission):
  any value over 4096 characters, for every plugin, shows as its size, a short SHA-256 and its
  first 200 characters (a GitHub release file no longer shows as 1.4 MB of base64); display
  only, the replay after a yes sends the whole value.
- **The screens of labels and rules** (intent scope-a-mission-with-my-own-labels, labels L3).
  - An account's page reads it in its service's words: its items are listed under the word of
    the level a mission ticks ("Repositories", "Projects"), each with a Label column (your
    labels, the service's own words beside them, marked as the service's) and a Missions count
    that includes the missions holding one of its labels; one short line above them reads your
    patterns and rules back ("stable = main · dev = by hand · stable never with dev") and ends
    with "Change the rules". A Label cell gives the item a label by hand; "Edit" keeps its
    name, hidden mark and the plugin's lists.
  - `/accounts/<id>/labels`: "+ New label" gives a label to every item matching a pattern or by
    hand to the items you tick, and reads it back with today's matches before saving; the rule
    editor ("Never [a] with [b]") offers only the labels the plugin lets a rule name and reads
    the rule back in plain words with what it touches today. A rule that running missions
    break lists them and asks; written anyway, nothing in them changes and their calls on the
    account are refused until each is changed.
  - Connecting an account goes on in two steps: the labels, then the rules, nothing set in
    advance; the first account too (see Removed).
  - The mission picker is titled in the service's word ("Which repositories may the agent
    touch?") and offers a label now and later ("Every staging project, now and later") or items
    by name; nothing is ticked in advance, an item a rule excludes is greyed with the rule in
    plain words, and a line under it names the account's rules. A card holds one label: a
    trust level per label is a card per label. The card's head reads what was ticked, "now and
    later", then today's matches. "+ future <items>" and "Select all" are gone.
  - The Activity record's "On" column is "Where": the account, then the item the call named.
- **Notion 0.4.1**: its spaces read "teamspaces and private spaces" in the plural. Needs its
  catalog entry.
- **Each service at its own level, part one** (intent scope-a-mission-with-my-own-labels, "Label
  and grant each service at its own level"; migration 0049).
  - An account's page opens on its top level in the service's word: "Vercel · team acme",
    "GitHub · repository acme-org/web", "Supabase · organization acme", named by the key's check
    (at connect, and at the next refresh for an account connected before); without one, the
    kind of key ("Cloudflare DNS · API token").
  - The labels page, and the two steps of a new connection, show what the plugin suggests:
    "Suggested by the plugin: preview never with production · Add" on a Vercel account. Nothing
    is written until "Add"; a suggested rule that running missions break opens the rule editor
    with them listed.
  - A mission's GitHub card ends with the git remote of each repository it holds, beside the
    rights the card already shows; the separate "Git" block of the mission page, which said
    them again in git words, is gone.
  - The Activity's "Where" reads the whole path a call named, level by level: "Vercel Acme ›
    web › preview", not only the project. A call is recorded with its path from this release
    on; earlier entries keep the account and the item they had.
  - The Supabase reference says that a project can hold preview branches, each carrying
    Supabase's own label `preview`; it no longer says Supabase runs one project per
    environment.
- **Plugins GitHub 5.8.0, Vercel 4.6.0, Supabase 6.8.0** (built on SDK 3.1): the account's top
  level; GitHub's card section; Vercel's suggested rule reads "preview never with production".
  Supabase's `list_projects` no longer answers `environment`, the old environment model's
  word: a preview branch says what it is with `branch_of` and `git_branch`.
  Need their catalog entries, after the catalog's toolchain moves to this release (a 3.1 build
  declares `^3.1.0`).

- **GitHub by branch** (intent scope-a-mission-with-my-own-labels, "Label and grant each service
  at its own level"; GitHub plugin 6.0.0, built on SDK 3.2; migration 0050; risk model §7.4).
  A GitHub account is one repository and a mission holds branches of it, by name or by label;
  the Activity's "Where" reads "GitHub vaubaan › acme/web › feat/x".
  - A call that names a branch, or defaults to one, must hit a branch the mission holds: a
    write, a file or commit read on it, a merge into it, its protection, a release cut from it.
    An omitted branch is the default branch (a merge with no base, a release with no
    `target_commitish`, a read with no `ref`). Calls on the whole repository (issues, pull
    requests, CI, releases listed, tags, branches listed) pass when the mission holds a branch
    of it, each still under its own risk and trust level. A tag pushed over git names a commit
    and is repository-wide, under the risk of writing a tag.
  - A branch made after the last refresh is held when a label the mission holds matches its
    name by pattern; otherwise it waits for the next refresh. Never on the repository that
    hosts the gateway.
  - The labels page suggests `protected`, given to the branches GitHub protects today
    ("Today: main, release-2"); you add it, or ignore it.
  - A revision is a branch name or a full commit id: a tag, a short id or `HEAD~2` in `ref`,
    `sha` or `target_commitish` is refused.
  - **The upgrade applies these defaults; adapt what does not fit:**
    - A mission that held a repository holds every branch of it, now and later: it holds a new
      label of the account named after the repository (`web` for `acme/web`; `web-all` when
      taken), pattern `*`.
    - Your labels on a repository move to its branches: one the repository carried is given to
      every branch (pattern `*`); any other is kept, given to nothing.
    - The repository rows of an account go; the gateway's start lists the branches again, in
      the background (20 s per account; the start never waits for it), with no manual refresh.
      A call that defaults to a branch while that read runs, or after it failed, is refused at
      once with a sentence saying why (still being read; the network did not answer in time or
      could not reach GitHub; GitHub refused the key, reconnect) and to refresh from the account
      page.
    - **Every GitHub account connected before 2026-11-16 (it names no repository, whatever the
      repositories its token reaches) is no longer served**: its discovery and its missions' calls are refused
      with a sentence asking its owner to reconnect it from Accounts, naming the repository,
      then to edit its missions to hold branches. **The dogfood's own `vaubaan-gateway` GitHub
      account, if it was connected before 2026-11-16, needs reconnecting after the update.**
    - Mission versions keep what they recorded; the Activity keeps the refs called then.
- **Gmail by the labels of your correspondents** (intent scope-a-mission-with-my-own-labels,
  "Keep my Gmail permissions through the change"; Gmail plugin 3.0.0, built on SDK 3.3;
  migration 0051; risk model §4.4, §7.5). A Gmail mission gets the whole mailbox, and what it
  may read, draft and send is written with your labels of the correspondents: "Read from
  internal", "Draft to partners", "Send to anyone not labelled".
  - On the account's labels page you give a label by address pattern (`*@myorg.com,
*@myorg.fr`) or by hand to the addresses you write; "Who" reads each label back, and "not
    labelled: anyone else". Your mailbox itself and automated senders stay built in, outside
    labels. On every service a label's pattern may now hold several, separated by commas
    (`main, release-*`).
  - A mission card offers "Read from", "Draft to" and "Send to" once per label of the account
    and once for anyone not labelled, each with its trust level. A label the permissions of a
    running mission name cannot be renamed or deleted until that mission changes; its patterns
    and addresses can, from the next call.
  - **A mail to several recipients needs the permission of each of their labels**: each is
    accepted, the strictest "ask me first" applies, each label's quota is charged. An address
    carrying two labels needs both.
  - A draft to someone not labelled is a permission like the others ("Draft to anyone not
    labelled"): no longer refused by the plugin, never granted by the upgrade.
  - **The upgrade applies these defaults; adapt what does not fit:**
    - Your mailbox's internal domains become a label `internal`, one pattern per domain
      (`*@myorg.com, *@myorg.fr`); none when the list was empty. **A public webmail domain
      (gmail.com, outlook.com, yahoo._, hotmail._, proton.me, free.fr… the list is in the
      migration) is never turned into a pattern: such a mailbox gets no `internal` from it and
      needs a look by hand.**
    - Allow-listed domains become the patterns of a label `partners`; allow-listed addresses
      are given to `partners` by hand.
    - Anyone else is not labelled: the unknown sender and the external recipient of before.
    - Each permission of a zone becomes the same permission on its label, same "ask me
      first" and limits: internal → `internal`, allow-listed and known external →
      `partners`, unknown and external → not labelled. Where two zones fall on one label line
      (known external and unknown senders of a mailbox with no allow-list), the stricter gate,
      the lower quota and rate and the longer window are kept; this period's counts add up.
      A permission on a label the account does not get (an empty list) goes: it covered
      nothing. "Any draft" (`gmail.draft-write`) goes: a draft's recipients price it now.
    - The trust levels redraw the cards: "Draft" and "Send" become "Draft to yourself" and
      "Send to yourself"; each label a permission was written for gets its "Read from",
      "Draft to" and "Send to" at the level "Search", "Draft" and "Send" had.
    - A mission that held a label on the mailbox now names the mailbox; the mailbox's labels
      and rules go. The internal domains and allow-lists leave the mailbox's settings; the
      sensitive labels stay.
    - Mission versions keep what they recorded; the Activity keeps the permissions called then.
    - A refusal an agent may still hand to `request_permission` (migration 0052) names the
      new permission of each of its lines, by the same mapping on the account of its
      holding. A line with no clear new one (a label the account does not get, "Any draft",
      a draft to anyone not labelled, a holding gone) is deleted, and so is a refusal left
      with no line: the agent refused again asks again. An open permission request is
      found again by a migrated refusal instead of being asked twice.
- **Plugin Gmail 3.0.0** (built on SDK 3.3): `gmail.read-from`, `gmail.draft-to` and
  `gmail.send-to` are accepted per label of the correspondents; the zone permissions
  (`read-from-zone-internal`, `-known-external`, `-unknown`, `draft-write`,
  `draft-to-zone-internal`, `-allowlist`, `-external-unbounded`, `send-to-zone-internal`,
  `-allowlist`, `-external`) are gone, and so are the mailbox's `internal_domains`,
  `allowlist_domains` and `allowlist_addresses`. `describe_zones` answers the labels. Needs its
  catalog entry once the catalog's toolchain moves to this release (a 3.3 build declares
  `^3.3.0`).
- **Plugin GitHub 6.5.0** (built on SDK 3.2): the account's items are branches
  (`owner/repo:branch`); the account listing of `GET /user/repos` and its hidden public
  repositories are gone; the CI acts and the verb Run CI, a run's artifacts, deployments and
  environments, the repository's secrets and variables, one release edited, published and its
  files (above). Needs its catalog entry once
  the catalog's toolchain moves to this release (a 3.2 build declares `^3.2.0`).

### Fixed

- **A refusal recorded before the alpha.39 update can be granted** (migration 0053). Migration
  0048 dropped every qualifier that is no service label (Supabase's, Fly's, Upstash's…) from
  missions and requests but not from the stored refusals: one handed to `request_permission`
  after the update opened a request on `supabase[prod].auth.user-write-one`, and granting it
  failed ("Not a risk of the Supabase catalog"). Its lines and risks now name the unqualified
  risk, and an open request made from one before is found again instead of asked twice.
- **A permission request a migration rewrote reads what it asks** (labels L5). An open Gmail
  request kept the old zone id in its display field while migration 0051 rewrote its lines,
  and the grant read both: granting it failed. A request's permissions are now read off its
  lines, so a renamed permission shows, and is granted, under its new id.
- **The plugin page words a label by what it is** (intent scope-a-mission-with-my-own-labels).
  Its "Environment" callout is "Labels": the rule comes from the plugin's `paths` (a service
  label read on each call, one the service gives the item, or the owner's labels of a level
  that qualifies permissions), and each label the catalog names reads as what it is: "the
  environment production" for Vercel, "the mode live" for Stripe, "anyone not labelled" for
  Gmail's `unlabelled`, never an environment. The map's toggle takes the service's word
  ("Environment", "Mode"), and a note names the permissions a label of the owner moves to
  another row ("In another row for anyone not labelled"). `plugins.json` writes `labels` and
  `label_variants` in place of `environment` and `env_variants`.
- **Plugin summaries and descriptions in the labels' words**: Railway 6.3.1, PostHog 0.2.1,
  Upstash Redis 4.3.1, Resend 0.8.1 and Brevo 0.3.1 no longer say the owner labels items
  "with an environment" or that a send leaves only from a staging domain. Each needs its
  catalog entry.
- **Plugin Vaubaan 0.8.1**: its tool descriptions describe holdings, labels held now and later
  and the account's rules; `default_env`, `future: true`, `{ scope: 'account' }` and
  `resource-set-mixed-env` are gone from them.

### Removed

- **The starter mission.** A person's first account no longer leads to a mission filled in for
  it: it goes through the labels, then the rules, like any other, and ends on the account's
  page. The first mission starts from "New mission": the account's page offers it under
  "Missions using this account" while none does, and `/missions/new?account=<id>` opens the
  blank form on step 2 of "+ Add an account" for that account (nothing ticked, no name, no
  trust level), or the blank form with nothing picked for an account the person cannot use; the
  home offers it to someone who has none. Missions already created from it are unchanged. The
  intents counting the actions to the first call ("Count four actions from a first account to
  the first call", "Count six actions from the download to the first call") are withdrawn with
  it: the walk from a first account to its first mission is the criterion.
- **What environments left behind** (labels L5). The registry holds every plugin it loads to
  the rules `definePlugin` applies: the lighter `load` rules kept for 1.x builds are gone, and
  every build the catalog publishes passes. The management door speaks of labels:
  `list_my_accounts` gives `qualified_risks` (`read_on_call`, `service_labels`,
  `without_service_label`) and each resource's `service_label` in place of
  `env_qualified_risks` and `env`; `get_catalog` gives each risk's `qualifier` and
  `label_read_on_call`; the preview's codes are `holdings-overlap`, `holdings-mixed`,
  `unresolvable-label`, and its notices `resource-without-service-label` and
  `resource-label-not-in-catalog`. A refusal says "an item with no service label". The
  mission History counts cards added and removed, the permissions table and a trust-raise
  offer name a card ("Card 2: partners"), never a resource set. The unused service
  reference's environment section, `checkAcceptableInEnv` and the unread
  `resource_set_label` are removed.

### Plugin SDK

- **3.3.0 — labels of a level that qualify permissions** (ADR
  a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-08 "Gmail's
  correspondents qualify its permissions"). New optional `UserLabelLevel.qualifies` (never
  granted nor named by a rule, pattern on the identifier), `RiskEntry.qualified_by` (accepted
  per label of the account and `unlabelled`) and `MacroAction.per_label` (`'Draft to {label}'`);
  the owner's labels reach the plugin in `ClassifyAccount.labels` and `ExecuteContext.labels`
  (`IdentifierLabel`). New exports `labelsOfIdentifier`, `matchesLabelPattern`, `NOT_LABELLED`,
  `qualifyingLevels`, `qualifierOnPath`, `labelOnPath`, `qualifierIssues`, `sampleAccount`;
  `SampleCall.labels`. A pattern may hold several globs separated by commas. Additive:
  `SDK_CONTRACT_SINCE` stays 3.0.0.
  The registry holds every build it loads to the rules `definePlugin` applies: the lighter
  `load` rules kept for 1.x and 2.x builds (refused by their range since 3.0) are removed;
  every build the catalog publishes passes them.
- **3.2.0 — a level qualified by another, a suggested label marked by discovery** (ADR
  a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-08 "GitHub
  granted by branch"). New optional `PathLevel.qualifiedBy`: its items' refs join the parent's
  ref (`acme/web:main`), matched level by level by the host; new exports `qualifiedRef`,
  `topRefOf`, `qualifiedItemsOnSlice`, `itemRefsOfSlice`, `QUALIFIED_REF_SEPARATOR`. New
  optional `LabelSuggestion.label.marked`, a metadata key: the host gives the label by hand to
  the items discovery marks so. `pathsIssues` checks both. Additive: `SDK_CONTRACT_SINCE` stays
  3.0.0.
- **3.1.0 — a section on the mission card, the account's top level** (ADR
  a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-08). New
  optional `ServicePlugin.missionCard(input)`: from the items a card reaches and the host's
  `gitRemoteOf(ref)`, plain lines and values to copy (`MissionCardSection`, `MissionCardLine`,
  `MissionCardInput`, `MissionCardItem`), drawn by the host within `MISSION_CARD_LIMITS`
  (`missionCardIssues`); `definePlugin` refuses a `missionCard` that is not a function. New
  optional `CredentialCheck.top` (`AccountTop`, `{ word, name }`). Additive: `SDK_CONTRACT_SINCE`
  stays 3.0.0, so a 3.1 gateway runs the published 3.0 builds.

## [2.0.0-alpha.39] - 2026-12-08

### Changed

- **Labels, rules and what a mission holds replace environments, resource sets and the
  default environment** (intent scope-a-mission-with-my-own-labels, "Have the gateway hold the
  rules" and "Keep my missions working through the change"; migration 0048). A mission holds,
  on each account, a label now and later and/or items named one by one; what a label reaches
  is read at each call, so an item given it later is covered and one relabelled out of it no
  longer is, and nothing is written into the mission when an item appears. A "Never in the
  same mission" rule of the account is checked when a mission is saved (refused with the
  picker's sentence, whatever the client) and at each call (a mission that now holds what a
  rule keeps apart is refused on that account). An account's labels and rules are read and
  written at `/api/accounts/<id>/labels` and `/api/accounts/<id>/rules`; the screens that
  edit them come with the next release. **The upgrade applies these defaults; adapt what does
  not fit, and expect a call to get another answer than before:**
  - Vercel's `prod` (production), `preview` and `development` become service labels read on
    the call's path; a Supabase preview branch's `preview` and Stripe's `test` and `live`
    become service labels given by discovery. Every other environment of today becomes a label
    of the owner's of the same name, given by hand to the items that carried it.
  - The default environment of an account goes: an item without an environment of its own
    gets no label.
  - Each account with two environments or more gains one "Never in the same mission" rule
    keeping those labels apart.
  - A resource set with future resources on, in an environment, holds that label now and
    later with its trust levels, and keeps by name only the items it created; any other set
    keeps its items by name.
  - Only a service label qualifies a risk: a line qualified by another word
    (`fly[staging].deploy`, every Supabase qualifier) becomes the unqualified risk on the same
    holding; two lines that fall together keep the strictest gate and limits, and their
    counters add up. Vercel's and Stripe's qualified risks stay.
  - A plugin build made before labels (its catalog qualifies a risk by a word that is not one
    of its service labels, such as Stripe 0.6.0, which declared `test` and `live` as user
    labels) is never run as it is: at the start, an installed one is replaced by the catalog
    version this release knows, audited as the start and shown on Administration › Plugins.
    When the catalog cannot give it, or for a pin, its accounts are not served, on Now and on
    their page, and each call is refused with the sentence ("The Fly.io plugin 0.6.0 is not
    loaded: built before labels, catalog unreachable", "…pinned at 0.6.0, built before
    labels: unpin or update"). `definePlugin` refuses such a catalog at build.
  - An agent's proposal that gives an account's items in one line, or "all" of them, gets one
    holding per label the account tells apart (its items' service label and the labels its
    rules name), each with the proposal's trust levels and the lines that apply to it, and
    never one holding merging staging and prod; items with none of those labels join the
    first. A rule of the account then refuses what it keeps apart, as for any mission. A
    mission card names the label it holds beside the account ("Supabase · Acme (staging)").
- **Every plugin catalog qualifies a risk by its own service labels only** (ADR
  a-plugin-declares-levels-labels-and-rule-names-on-its-paths, now accepted; risk model §4.4).
  A merged risk carries the strictest vector it had (the production one), so the trust levels
  of a new mission may ask first where they ran freely on staging before; set a holding's trust
  level per label instead. A risk the catalog once refused on production says so in its reason.
  - Fly.io 0.7.0 (catalog 7): the 17 writes on an app lose their staging and prod forms;
    `machine-config-write` and `deploy` keep their public visibility everywhere.
  - Supabase 6.7.0 (catalog 12): the 25 qualified entries lose staging, prod and preview alike;
    `preview` stays a service label to hold and to name in rules. The bulk writes
    (`bulk-row-write`, `storage.bulk-object-write`, `auth.bulk-user-write`), `branch-delete`
    and `branch-reset`, once refused on prod, become account-wide.
  - Upstash Redis 4.3.0 (catalog 11): the 7 write risks lose development, staging and prod.
  - Railway 6.3.0 (catalog 9): `read-variables`, `deploy` and `upsert-variable` lose their four
    forms; `deploy` and `upsert-variable` are costly to undo everywhere, so a deploy asks first
    up to Trusting.
  - Brevo 0.3.0 (catalog 2) and Resend 0.8.0 (catalog 9): `send-email-external-unbounded`,
    once allowed from a staging or dev domain only, is one irreversible risk that Careful leaves
    out.
  - SSH 2.2.0 (catalog 9): the five command risks lose dev, staging and prod and carry the
    production vector on every host.
  - Stripe 0.7.0: `test` and `live` are service labels at the mode level, given by discovery
    from the key's mode; its 17 risks keep their `[test]` and `[live]` forms. Vercel keeps
    `preview`, `development` and `prod`.
  - The plugin template 0.4.0 says that only a service label qualifies a risk.
- **An agent reads "holding 2"** where a refusal or the mission catalog said "resource set 2",
  when an account of the mission has several holdings.

### Removed

- The ADRs the labels replace: resource-set-is-one-environment-with-optional-future-resources,
  resource-sets-partition-a-mission-connection and preview-branches-are-discovered-resources;
  connect-driver-and-resource-curation loses its default environment.

## [2.0.0-alpha.38] - 2026-12-07

### Added

- **A team from Microsoft Entra ID shows its name, not its object id** (intent
  bring-my-team-onto-vaubaan, "See my directory's teams by their names"; migration 0047): at
  each member's sign-in through an Entra ID tenant, the gateway reads the names of the groups the
  claim carries from Microsoft Graph, with the access token the sign-in already gets: no new
  scope, nothing to configure. The share dialog, an account's owner, the administrators' group,
  the Teams page, the activity and the sign-in page name the group by that name, its id in the
  tooltip. A group Graph gives no name for (the tenant has not granted GroupMember.Read.All)
  shows its id with "name not readable" and a link to the handbook step that grants it; one no
  member has signed in with since shows "name not read yet"; one no member carried at sign-in
  for 30 days says "not seen at sign-in since <date>". A Graph read that fails is a warning in
  the log: the sign-in goes on and the last name read stays. Untested against a real tenant yet
  (handbook authentication, "Entra ID group names").
- **An agent debugs a failing run without leaving its mission** (GitHub plugin 5.6.0; intent
  let-my-agent-build-and-debug-my-ci): `get_workflow_run` reads one run with its attempt, head
  branch, head commit, event and conclusion; `list_workflow_runs` also filters by head commit
  (`head_sha`) and event, pages with `page`, and answers each run cut down the same way;
  `list_commit_statuses` reads a commit's statuses and their combined state. Each is a read under
  `github.read-meta` (catalog 18): a mission that reads runs reads them too. The token guide asks
  Commit statuses (read), and its link opens GitHub's new-token page with the name and every
  permission already set (the person still picks the repository); a call GitHub refuses for a
  permission the token lacks names the permission to add to the same token at GitHub, no
  reconnection, and so does a refused git push. Check runs and their annotations are not read: a
  fine-grained token cannot call GitHub's Checks API.

- **A gateway update that outgrows a plugin degrades, it never stops the start** (intent
  install-a-plugin-on-my-gateway, "Keep my services served when a gateway update outgrows an
  installed plugin"): an installed plugin whose SDK range the gateway refuses is replaced at the
  start by the catalog version this release knows, downloaded, verified and activated as the
  start (audited); Administration › Plugins shows what was replaced, from which version to which.
  When the catalog cannot give it (unreachable, not listed, signature refused, its version too old
  as well), the gateway starts without it: its accounts say why on their page and on Now ("The
  Notion plugin 0.2.0 is not loaded: SDK too old, catalog unreachable"), each call through them is
  refused with that sentence, and every other service serves. A pin refused for its SDK range is
  never replaced and no longer stops the start (exit 78): its accounts read "pinned at <version>,
  which this gateway no longer loads: unpin or update". Every other pin refusal still stops it.

### Changed

- **Plugin SDK 3.0: a plugin declares levels, labels and rule names on its paths** (ADR
  a-plugin-declares-levels-labels-and-rule-names-on-its-paths). **Breaking for plugin authors and
  for every installed or pinned plugin**: `resourceNoun`, `envOf` and the data model's
  `envScopable` are gone; `paths` replaces them (below). A 3.x gateway loads only 3.x builds
  (`SDK_CONTRACT_SINCE` 3.0.0): a 0.9.4–2.x build is refused (and replaced or left unserved, see
  Added). Moved to 3.0: the template (0.3.0), Vercel (4.5.0, its environments are the service
  labels production, preview and development read on the path), Supabase (6.6.0, `preview`
  given by the discovery), GitHub (5.7.0); `@vaubaan/plugin-cli` 0.5.0 writes `^3.0.0`. What a
  person sees is unchanged: the noun of a service is the word of the level a mission ticks, and a
  Vercel call's environment is the label its path names, as before.

- **Each plugin asks exactly the permissions its tools use** (intent
  connect-a-service-with-a-key-i-make-there; ADR one-place-to-authorize-services-token-first,
  amendment 2026-12-07): every resource the person picks stays whole, each mission narrowing it,
  but no permission is asked that no tool uses, and the person is never handed a long list to tick:
  where the narrow grant means ticking permission after permission, the guide asks the coarser one
  the service offers and says why in one line. Stripe keeps its secret key and says why (Stripe
  plugin 0.5.4); Supabase keeps its Full access preset. A service whose token offers no choice (Asana, Axonaut,
  Brevo, CalDAV, Context7, Fly, Gmail, Railway, Vercel) says so on the connect page.

### Plugin SDK

- **3.0.0 — the paths declaration** (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
  New required `paths: { levels, grant, serviceLabels?, userLabels, ruleCanName, suggest? }`:
  the levels of the paths in the service's own word, the levels a mission ticks, the words the
  service gives some items with their effect and where they are read (`path` or `discovery`),
  where a person labels items (by pattern on the identifier or the name, by hand, or both), the
  levels a "Never in the same mission" rule may name, and suggestions shown, never applied.
  `definePlugin` checks it against the data model (`pathsIssues`), each issue naming the field
  and why. New: `PathsDeclaration`, `PathLevel`, `ServiceWord`, `PathServiceLabel`,
  `UserLabelLevel`, `PathSuggestion`, `grantWord`, `labelledLevels`, `serviceLabelOnPath`,
  `readsLabelsOnPath`, `pathsIssues`. Removed: `resourceNoun`, `ResourceNoun`, `envOf`,
  `EnvOf`, `envFromSliceSegment`, and `envScopable` of `@vaubaan/shared`'s data model.
  **Contract break**: `SDK_CONTRACT_SINCE` is 3.0.0 and `sdkBuildRange('3.0.0')` is `^3.0.0`.

- **2.0.0 — a credential asks exactly what the tools use** (ADR
  plugin-sdk-1-0-keeps-the-0-9-4-contract, amendment 2026-12-07). `definePlugin` refuses a
  permission or an OAuth scope that names no tool, a tool none serves, a `read-write` grant whose
  tools only read (as their `examples` classify), and an empty list of permissions without
  `noPermissionChoice` (the guide's sentence when the service's token offers no choice). An `oauth2`
  way adds `scopeUses`: for each scope, `{ name, access, tools }` or `{ name, signIn }`. New:
  `noPermissionChoice`, `scopeUses`, `OAuth2ScopeUse`, `SignInScope`, `isSignInScope`, `toolWrites`.
  **Breaking for authors only**: what a host reads of a build is unchanged, so `SDK_CONTRACT_SINCE`
  stays 0.9.4 and a build declares `^0.9.4 || ^1.0.0 || ^2.0.0`: 1.x builds keep loading, and a 1.x
  gateway loads 2.x builds (`@vaubaan/plugin-cli` 0.4.0 writes the range).

## [2.0.0-alpha.37] - 2026-12-04

### Added

- **A Google Drive or OneDrive account can be limited to folders** (Google Drive and OneDrive
  plugins 0.2.0; ADR drive-folder-is-a-resource-proven-by-its-parents): the owner pastes folder
  links or ids in the account's new Folders setting. Each folder becomes a resource named by its
  path, ticked in a mission like any other, and the whole drive is no longer one. Before anything
  is sent or returned, every item a call names is proven under the folder by walking its parents
  (one request per level): an id from elsewhere, a shortcut's target outside, an item shared with
  the person, an item with several parents or the top of the drive is refused, and a search answers
  only what lies under the folder. A folder removed from the setting is refused from the next call.
  Saving an account's settings now refreshes its resources at once.

### Fixed

- **Long names, identifiers and labels stay inside their box**, at 1440, 1024 and 390 px: a long
  resource no longer runs over the request beside it in Waiting for you, an agent's label wraps in
  the feed and the activity tables, a service's description no longer breaks a word per line on a
  phone (Reference), the path bar shortens its steps down to an ellipsis, and the setup kit keeps
  its titles whole. Every console page is now checked with long data at the three widths.
- **A Notion database's data source is recognized again** (Notion plugin 0.3.1): Notion writes a
  database's data source as `{{collection://…}}`, which the gateway did not read, so every call
  naming a data source (a page created in it, a query of its rows) was refused as "not a data
  source of the database". Naming the database itself as the parent is no longer needed.

## [2.0.0-alpha.36] - 2026-12-03

### Changed

- **Notion connects as the person, through Notion's MCP server, one resource per teamspace**
  (Notion plugin 0.3.0; ADR notion-resource-is-a-teamspace-filtered-not-proven): the person signs
  in at Notion and chooses a workspace; nothing to create or paste. A resource is a teamspace they
  joined (the first ten Notion lists) or Private, and a teamspace joined later can join a mission.
  The plugin rewraps 16 of Notion's MCP tools (search, fetch, database queries, pages, databases,
  comments) plus `list_spaces`. Before each call, every page it names is placed in the call's space
  from Notion's own answers; a page Notion does not place there is refused. This is a filter, not a
  proof: a page just moved out of a teamspace can still be reached until Notion's search catches up
  (accepted by the owner, threat model A49). Moving, trashing and changing a database's columns are
  permissions of their own; the risk catalog is new (catalog 7). **Upgrade step: a Notion account
  connected with an internal connection token reaches nothing and says it was connected a way Notion
  no longer offers. Its owner reconnects it, and its missions pick the new teamspaces again.**
- **A Fly account's allowed images are a setting of the account, not of its key** (Fly plugin
  0.5.0, Plugin SDK 1.2.0; ADR account-settings-live-outside-the-key): the owner changes "Images
  machines may run" in the Settings section of the account's page, without pasting the token again
  and with no refresh: the next call reads the new list. The Fly connect form asks only for the
  token and the organization. Each change is one `account-settings-changed` audit entry, values
  before and after. No copy of the list sits on the apps any more, and the "refresh the account's
  resources" refusal for a missing list is gone. **Upgrade step: the list a Fly account had in its
  connect form is not carried over. Its owner must re-enter it in the account's Settings**; until
  then the default (`ghcr.io/vaubaan/gateway`) applies. The token stays as it is.
- **Plugin SDK 1.2.0: `accountSettings`**, what a plugin's account allows apart from its key. The
  gateway keeps their values in clear on the account (migration 0045), lets the owner edit them, and
  hands them at each call to `classify` (`ClassifyAccount.settings`) and to every `AccountContext`
  (`settings`); `accountSettingOf` reads one.

### Fixed

- **The OAuth broker admits Google Drive and OneDrive** (`@vaubaan/oauth-broker` 0.6.0): its
  provider table now lists Google's `drive` and Microsoft's delegated `Files.ReadWrite`, which the
  gateway has admitted since 2.0.0-alpha.33. A broker still on 0.5.0 answers `invalid_scope` to
  `/flows` for both plugins.
- **Connecting Notion follows Notion's own screens again** (Notion plugin 0.2.2): the guide starts
  in the Notion app (Settings › Developer › "Open developer tools"), warns not to use "New token"
  (a personal access token is refused), then Developer connections › New connection with the "API
  token" authentication method. Notion's words are back (connection, Add connection) where a
  renaming had turned them into "account", along with the Developer portal and documentation links
  it had broken.
- **A broker that does not serve a service yet says so**: when the enrolled OAuth broker refuses
  the plugin's scopes or provider (`invalid_scope`, `unsupported_provider` at `/flows`), the
  connect page says it does not serve this service yet and that retrying will not help, instead
  of "Retry in a moment". A test fails when the provider table changes without a new broker
  version (`apps/oauth-broker/provider-table-releases.json`).
- **Gmail and CalDAV say "connection" again for a network connection** (Gmail plugin 2.0.2, CalDAV
  plugin 0.2.2): "the connection to imap.gmail.com was refused or reset" and "the server sends the
  connection to a host outside …", which the connection → account rename had turned into
  "account".
- **Fly deploys again** (Fly plugin 0.4.4): `deploy_image` and `scale_machine`, which change a
  machine under a lease, read the lease's nonce where Fly puts it (`data.nonce`), and no longer
  fail with "a lease with a nonce: unexpected answer" before touching the machine.

## [2.0.0-alpha.35] - 2026-12-02

### Added

- **How long a sign-in lasts is a setting**: 24 hours by default, from 1 to 720 hours on Setup
  ("Sessions"), or `sessions.lifetime_hours` / `VAUBAAN_SESSION_LIFETIME_HOURS` in the
  configuration, which then makes the field read-only. Changes are audited as `config-changed` on
  `instance-config:session-lifetime`.
- **The sign-in buttons carry Google's, Microsoft's and GitHub's own logo**, on the sign-in page
  and the setup; a sign-in provider an administrator configured shows it when its issuer is
  Google, Microsoft Entra ID or GitHub.
- **"Remember my email"** on the sign-in form, unticked by default: the address is kept in this
  browser and fills the field at the next visit. It keeps no password and lengthens no session.
- **The V fills about three quarters of every square icon**: the touch icon of the site and the
  interface, the install and notification icon, and the desktop app's icon, now a rounded light
  tile. Vaubaan's own service mark draws the Trace V (Vaubaan plugin 0.7.1).
- **The setup's account screen in two cards**, a provider's account or an email and a password,
  saying "One sign-in method per account — your choice is final"; the sign-in page says it in
  one line. Without mail, the key screen
  and the password card say the encryption key is how a forgotten password is recovered.
- **Meta Ads plugin 0.1.0** (`meta-ads`): a System User token of the person's own Business
  Manager, pasted, one resource per assigned ad account. Campaigns, ad sets, ads and results to
  read; pausing; daily budgets and bids changed only within the ceilings the owner sets on each ad
  account (`max_daily_budget`, `max_bid`, in major units of its currency, empty at discovery);
  campaigns created paused; activation under the highest permission. The token never reaches the
  agent. Published by the catalog.
- **Brevo plugin 0.1.0** (`brevo`), email only: an API key, one resource per sending domain and per
  contact list. Transactional emails held by their worst recipient against the domain's zone lists
  (Resend's model; an external send only from a staging or dev domain), batches of up to 100
  versions under a permission of their own, contacts and list membership, campaigns drafted to one
  list and sent under the highest risk. Published by the catalog.
- **Mux plugin 0.1.0** (`mux`): an access token over one Mux environment, the account's one
  resource; videos, uploads, live streams and playback metrics to read, with every stream key
  withheld; a video imported from an https URL, a playback id added (public under a permission of
  its own) or removed, a video deleted (irreversible, its own permission), live streams created,
  enabled, disabled, reset and deleted. Published by the catalog.
- **PostHog plugin 0.1.0** (`posthog`): a personal API key in the US or EU region, one resource per
  project; dashboards, insights, experiments and error issues to read, SQL over the raw events
  under a permission of its own (personal data), insights, dashboards and annotations to save, and
  feature flags to change or delete under their own permissions. The tools call PostHog's REST API
  under the names of PostHog's MCP tools (ADR posthog-tools-from-the-rest-api). Published by the
  catalog.
- **Connecting an account from an agent is a permission a person sets per mission.** The import
  route is decided like a tool call: the permission **Connect an account in my name**
  (`vaubaan.account-connect`, row 2: the gateway then holds a key acting as the person), in the
  new macro-action **Connect accounts** of the Vaubaan plugin (0.7.0, catalog 4). At Careful the
  creator approves each account first: the route answers `approval-required` with the request's
  URL, and the same `curl` connects once approved. At Trusting and Autonomous it runs freely. The
  key is in neither the call's fingerprint, the audit entry nor the approval request; the approval
  screen titles the call "Connect an account in my name". The Reference, the Vaubaan plugin page
  and the documentation (platform management, accounts) describe the capability; only the `curl`
  recipe stays with `vaubaan__how_to_connect_account`, which now names the permission.

### Changed

- **A web session lasts 24 hours from its sign-in, and an hour without use no longer ends it.**
  It replaces the 8 hours absolute and the 1 hour idle limit. A shorter lifetime set on Setup
  ends the older sessions at their next request.
- **BREAKING: a mission must hold "Connect accounts" for its agent to connect an account.** A
  mission issued on 2.0.0-alpha.34 that holds the Vaubaan account but not the new permission is
  refused `risk-not-accepted` by `POST /api/accounts/import` until its creator ticks "Connect
  accounts" on it. There is no migration and no default grant.

### Fixed

- **A Supabase token limited to chosen projects connects (plugin 6.5.0).** The check at paste read
  the organizations, which such a token may not (Supabase answered 403), and the guide asked for
  the whole organization. The check now lists the projects the token reaches and names the account
  after them when the organizations are refused; a token that reaches no project is refused,
  saying to choose the projects under Resource access and Projects (account-wide) at Read only.
  Discovery names each project alone in that case. The guide follows Supabase's token screen:
  Resource access › Project with the projects the agents will use, the Full access preset, Expires
  in, and the permission names Supabase gives (Projects (account-wide) added; `list_buckets` under
  Storage, not Storage config).
- **Vercel 4.4.0 is withdrawn: plugin 4.4.1 is 4.3.1 again.** 4.4.0 answered a report that was about
  a Supabase token, not a Vercel one: its check of a token limited to chosen projects, its REST-only
  mode for such an account and its "Full access" guide are removed, never tried against Vercel.
  An instance on 4.4.0 sees 4.4.1 as an update; going back to 4.3.1 would not be offered.
- **A refusal at connect names the service once.** "Vercel: Vercel: this token…" (and the same for
  every plugin that writes its name in its own refusal) now reads "Vercel: this token…".

## [2.0.0-alpha.34] - 2026-12-01

### Highlights

- **An agent connects an account by its key, and the key never passes through the model.** The
  agent asks `vaubaan__how_to_connect_account` how, then pushes the key from its shell with `curl`,
  reading it from the `.env`.
- **Breaking changes**, each stated below: `oauth.*`, `providers.*` and `limits.connections` stop
  the start; `mixed_env` is gone, and the resource sets that mixed environments are split; a
  database copy made before migration 0036 is no longer restored.

### Security

- **`cross-spawn` 7.1.2** (GHSA-ghv9-86vm-4v8m, critical): 7.0.6, reached through the MCP client,
  `argon2`'s `cross-env` and `eslint`, let a command be injected on Windows when it spawned a batch
  file.

### Added

- **An agent connects an account by its key, from its shell.** `POST /api/accounts/import`
  connects an account of a service that takes a key (`{ service, fields, name?, alternative? }`),
  authenticated with the same mission key as `/mcp` (`Authorization: Bearer
$VAUBAAN_MISSION_TOKEN`). The account is connected in the name of the mission's creator; only a
  mission that holds its creator's Vaubaan account may call it, never with a teammate's key. The
  service checks the key first: a key it refuses stores nothing. The audit's `account-created`
  entry names the calling mission (`via_mission_id`). The gateway serves the tool
  `vaubaan__how_to_connect_account` itself, to the same missions: it takes only `{ service }` and
  answers the route, the fields and the `curl` command. It never receives a secret, and an extra
  argument is refused without being echoed. The descriptions of `vaubaan__list_my_accounts` and
  `vaubaan__get_catalog`, and the Reference page, point to it (ADR
  agent-connects-an-account-by-its-key).

### Changed

- **BREAKING: `mixed_env` is gone; the resource sets that still mixed environments are split.** A
  set stored before the one-environment rule (migration 0033) that held resources of several
  environments is now one set per environment. Each new set keeps the permissions that apply
  there, its trust levels and the usage it had already consumed. A whole account that had no
  resource yet takes only the future resources of its default environment. The mission's history
  is rewritten the same way, and the stored versions lose the `mixed_env` key. The column goes
  (migration 0044), and the edit screen no longer splits such a set when it opens. A rollback to
  a version from before this release may restore less than it held, never more.
- **BREAKING: `limits.connections` is refused.** It was the old name of the accounts ceiling. It
  and its variable `VAUBAAN_LIMITS_CONNECTIONS` are no longer read in place of the new ones. An
  instance that still sets either stops at start with exit 78 and asks for `limits.accounts` /
  `VAUBAAN_LIMITS_ACCOUNTS`.
- **BREAKING: `oauth.*` and `providers.*` are refused.** These are the keys of the retired
  authorization server (`oauth.*`, `VAUBAAN_OAUTH_*`) and of the OAuth clients an administrator
  declared (`providers.<id>.*`, `VAUBAAN_PROVIDER_*`). They used to start the instance with a
  warning; now it stops with exit 78, naming every key and variable to remove. `oauth_brokers.*`
  is unaffected.
- **BREAKING: a database copy made before migration 0036 is no longer restored.** In such a copy
  the accounts table still has its old name, `connections`. To use one, restore it on
  2.0.0-alpha.33 or older, start it there (the start migrates it), and back it up again (handbook
  store).

## [2.0.0-alpha.33] - 2026-11-28

### Highlights

- **The first published release with Vaubaan for macOS**: 2.0.0-alpha.32 was tagged but not
  published, so all of its changes ship here: the Mac app that updates itself, the setup in two
  screens, sign-in with Google, Microsoft or GitHub on your computer, and the path from a first
  account to the agent's first call (the 2.0.0-alpha.32 section of CHANGELOG.md).
- **Google Drive and OneDrive**: an agent lists, searches, reads and adds files.

### Security

- **The image installs Debian's security updates at its build.** The base image
  `node:26.13.1-bookworm-slim` shipped `libpam` and `libzstd1` with HIGH vulnerabilities Debian had
  already fixed (CVE-2025-6020, CVE-2026-124851); 2.0.0-alpha.31's image carries them. Upgrade
  to this image.

### Added

- **An upgrade leaves a copy of the database the former version can go back to.** Before a start
  migrates the store, it writes `pre-migration/<store>.<time>.<from>-to-<to>.sqlite` beside it and
  keeps the three most recent; going back is the former image and `restore.mjs <copy> --force`. A
  copy that cannot be written stops the start before any migration (ADR
  store-copied-before-a-migration).
- **Google Drive (plugin 0.1.0) and OneDrive (plugin 0.1.0): an agent reads and adds files.**
  Five tools each: list a folder, search by name and content, read a file as text (Google Docs as
  Markdown, Sheets as CSV, Slides as plain text; OneDrive text files), upload a text file and
  create a folder. No tool shares, deletes or changes permissions. Reading what files are called
  and reading what they hold are two permissions; uploading is costly to undo and asks first at
  Careful and Trusting. Both sign in through the client serving `google` or `microsoft`: on an
  instance on your computer, Vaubaan's own (ADR local-instance-carries-installed-oauth-clients).
  `drive` is a restricted Google scope: until Google's review, its consent screen warns of an
  unverified app. The OAuth provider table admits `drive` and `Files.ReadWrite`.

## [2.0.0-alpha.32] - 2026-11-27

**Tagged, not published.** Its release run stopped at the image scan (the two HIGH vulnerabilities
fixed in 2.0.0-alpha.33): no image, no GitHub release, no app. Everything below ships in
2.0.0-alpha.33.

### Highlights

- **Vaubaan for macOS**: one app to open, the encryption key kept in the Keychain, a setup in two
  screens, sign-in with Google, Microsoft or GitHub. From this version on, it updates itself when
  you accept.
- **From a first account to the agent's first call in one path**: a mission filled in for the
  account, the agent told its mission at connection, and the page says when the first call
  arrives.

### Added

- **Vaubaan for macOS** (ADR desktop-app-tauri-shell-over-the-node-standalone-server):
  `Vaubaan-<version>-<arm64|x64>.dmg`, signed and notarized, beside each release. The app makes
  the encryption key on its very first start, keeps it in the Keychain, runs the gateway on
  `127.0.0.1` (port 3100, or the next free one up to 3199) and opens its window on it; any other
  address goes to the default browser, a download from the window lands in Downloads, and
  quitting the app stops the server.

- **A local instance is set up in two screens**: keep the encryption key, then one form for the
  person's email and password (or a Google, Microsoft or GitHub sign-in), who becomes the
  administrator and is signed in. The setup link is handed over by the app or the `docker run`
  output, never a token to copy; no second factor is enrolled by force in local mode.

- **A local instance signs in with Google, Microsoft or GitHub** (ADR
  local-instance-carries-installed-oauth-clients), through Vaubaan's installed-app clients, back
  on `http://127.0.0.1:<port>/oauth/loopback`. In the desktop app the consent happens in the
  default browser and the app's window takes the outcome.

- **A forgotten password is chosen again with the encryption key.** "Forgot your password?" leads
  to the key on an instance that sends no mail ("Use my encryption key" on one that does): the
  key proven in the browser, the page sets a new password, ends every former session and signs
  the person in. As loud as an administrator's naming: audited `password-recovered`, a banner for
  thirty days, the administrators told.

- **A first account leads to a mission filled in for it.** After connecting a first account,
  `/missions/new?account=<id>` opens the form with every macro-action at Careful (reads
  automatic, writes and deletions on approval); nothing is issued until the person saves. Under
  the key just shown, the page waits for the agent: connected, first call allowed, waiting for a
  yes, or refused with its reason, and the way to the activity.

- **The agent is told its mission at connection**: the MCP handshake answers with a short form of
  the mission's instructions (under 3,500 characters whatever the mission holds), so nothing is
  pasted in the agent's own instructions. `GET /mcp/catalog` carries the whole block; the kit
  keeps it for clients that read no server instructions.

- **A mission is added to its agent in that agent's own way**: one line of `claude mcp add` for
  Claude Code (the key in `~/.claude.json`, never in a project file), one line for Codex that
  appends the mission's table to `~/.codex/config.toml` only once, and for Claude Desktop an
  extension built per mission (`/missions/<id>/claude-desktop.mcpb`) that asks for the key in a
  sensitive field. The gateway writes no file of another application; the variable and the
  configuration that names it stay for any other client.

- **Google Calendar and Outlook connect on a local instance**, through Vaubaan's client on this
  computer: the consent asks the plugin's scopes only and comes back on the loopback; refresh
  and revocation go to the provider. Gmail stays on IMAP.

- **An owner renames an account from its page** ("···" › Rename), audited `account-renamed` with
  both names.

- **vaubaan.com publishes the desktop app's Microsoft application**
  (`/.well-known/microsoft-identity-association.json`), for Microsoft's publisher check.

- **The macOS app updates itself, when you accept** (ADR
  desktop-app-updated-by-the-tauri-updater-from-the-github-release). Once Vaubaan answers, then
  every six hours, the app reads `https://vaubaan.com/desktop/latest.json`; a newer release is
  offered in a dialog with its notes, marked when it fixes a security issue. **Install and
  relaunch** downloads it, checks its signature, stops the instance, replaces the app and opens it
  again on the same data, key and accounts; a failed replacement starts the running version again.
  **Later** downloads nothing. The release attaches `Vaubaan-<version>-<arm64|x64>.app.tar.gz`,
  their signatures and `latest.json` beside the `.dmg` files, when the updater key is set. The
  app's bundle version is now the whole version (`2.0.0-alpha.32`, not `2.0.0`). The first version
  with the updater is installed by hand; the next ones are offered.

- **GitHub (plugin 5.5.0): an agent reads the review of its pull request and answers it.** Until
  now it could open a pull request and comment on it, never read what the reviewers wrote. Five
  tools:
  - `get_issue_comments`: the conversation of a pull request (or the comments of an issue);
  - `get_pull_request_reviews`: each review's verdict (approved, changes requested…) and summary;
  - `get_pull_request_comments`: the comments made on lines of code, with the file, the line,
    the diff hunk and the thread each belongs to;
  - `get_pull_request_files`: the files a pull request changes, with their patch;
  - `reply_to_pull_request_comment`: a reply in the thread of a code comment.

  The three listings take `per_page` (at most 100) and `page`; their answers keep who, what,
  where, when and the link. The reads are under `github.read-meta`, the reply under
  `github.comment-write` (catalog version 17): a mission that ticks Read and Propose has them
  without being edited. Token permissions: Issues and Pull requests, already asked.

- **A catalog plugin shows its own icon before it is installed.** The connect picker and
  Administration › Plugins › Catalog drew a lettered square until the plugin was installed. Now
  `vaubaan-plugin build` writes the plugin's `icon` and `iconColor` in the archive's
  `vaubaan-manifest.json` (covered by the signature), the catalog's index carries them, and the
  gateway draws them (ADR service-icons-declared-by-the-plugin, amendment 2026-11-26). A plugin
  shows its icon once a version built with this CLI is in the catalog; an older gateway ignores
  the two fields. The nineteen catalog plugins are rebuilt for it, with no other change: Asana
  0.1.1, Axonaut 0.1.1, CalDAV 0.2.1, Cloudflare DNS 4.1.1, Context7 0.2.1, Fly 0.4.3, GitHub
  5.5.1, GitHub Projects 0.1.1, Gmail 2.0.1, Google Calendar 0.4.3, Miro 0.5.4, Notion 0.2.1,
  Outlook 0.1.3, Railway 6.1.1, Resend 0.6.3, Stripe 0.5.3, Supabase 6.4.1, Upstash Redis 4.1.1
  and Vercel 4.3.1.

- **Supabase (plugin 6.4.0): an agent reaches the preview branches of its projects** (ADR
  preview-branches-are-discovered-resources). Each preview branch a pull request opens is a
  resource of its own, under its own ref, named after its project and git branch and labelled
  `preview` by Vaubaan (a label the owner cannot change; a persistent branch is the owner's to
  label). A mission whose `preview` set takes future resources reaches each new branch without
  being edited, judged by the `preview` policy whatever its project's label. Four tools:
  - `list_branches`: a project's branches, with their ref, git branch, pull request and status;
    the branches it names that the gateway did not know are known a few seconds later;
  - `get_branch`: a branch's database settings, without its database password or JWT secret;
  - `delete_branch` and `reset_branch`: under the new `supabase.branch-delete` and
    `supabase.branch-reset`, in Administer, never on prod (catalog version 11); Supabase is asked
    first whether the ref is still a branch of its project, never its default branch.

  `list_projects` names a branch's parent (`branch_of`). Token permission: Branching (read, and
  read-write for deleting and resetting).

- **Plugin SDK 1.1.0: `resourceRevealingTools`**, the tools whose success may reveal resources
  the account does not know yet (a listing of preview branches). After one succeeds, the gateway
  runs the account's discovery once, off the request path; it adds nothing to the mission by
  itself. A gateway older than 1.1 ignores it. It also exports `SVG_PATH_DATA_PATTERN` and
  `HEX_COLOUR_PATTERN` from `@vaubaan/plugin-sdk/archive`, and refuses a risk catalog that still
  names the retired cap `calls_per_session_max`.

- **`@vaubaan/plugin-cli` 0.3.0: the archive carries the service's mark.** `vaubaan-plugin build`
  writes the plugin's `icon` and `iconColor` in `vaubaan-manifest.json`, so a catalog shows the
  icon before the plugin is installed. It needs `@vaubaan/plugin-sdk` 1.1.0.

### Changed

- **The living history of a mission is its mission log, in the store and the code** (ADR
  the-missions-session-becomes-the-mission-log). Migration 0043 renames `sessions` and
  `session_counters` to `mission_logs` and `mission_log_counters`, and every `session_id` column
  to `mission_log_id`, in place: no row changes, nothing to do at upgrade. `web_sessions` and the
  MCP transport's sessions keep their names; no tool answer changes.
- **Plugin SDK: the scope cap `calls_per_session_max` is removed.** It capped the calls of a
  mission's whole life, which the mission's budget already bounds, and nothing enforced it. A
  catalog that still writes it is refused (unknown key).
- **The activity of a mission is at `/missions/<id>/activity`**, named after its title;
  `/missions/<id>/session` is gone, with no redirect. The interface no longer calls a mission's history its "session": the Timeline, the edit page and a
  restored version say "mission log". A web session (signing in) keeps its name.
- **No redirect from an old page path any more.** `/connections`, `/requests`, `/audit`,
  `/services`, `/shares`, `/delegations`, `/settings/connected-apps`, `/admin/connections`,
  `/account/*` and `/activity?<Record filters>` answer as unknown pages; the style guide now says
  an older path is removed, not redirected. Protocol paths keep their names.
- **Vaubaan (plugin 0.6.0): `vaubaan__list_my_missions` answers `mission_log`**, no longer
  `session`, for the current period of a mission; the tool descriptions say "mission log".

## [2.0.0-alpha.31] - 2026-11-24

### Highlights

- **One `docker run` for an instance on your computer**: no domain name, no certificate, no
  sign-in provider, no key to generate.

### Added

- **Local mode** (ADR local-mode-for-an-instance-on-this-computer): `VAUBAAN_LOCAL=true` (`local`)
  runs an instance for the computer it runs on.
  `docker run -p 127.0.0.1:3000:3000 -v vaubaan:/data -e VAUBAAN_LOCAL=true ghcr.io/vaubaan/gateway:<version>`
  starts one on `http://localhost:3000`:
  - it supplies the public URL `http://localhost:3000`, the store `/data/gateway.db`, the master
    key `/data/master.key` generated at the first start (the setup still hands it over: keep the
    copy, it is the only one off the volume), and address windows shared by every caller; a key
    set by hand is kept and overrides them;
  - without a bootstrap token it makes one at each start and prints the setup link on the
    container's output until the setup is finished;
  - an `http` public URL is accepted in this mode only, on `localhost`, `127.0.0.1` or `[::1]`;
    any other host is a configuration error (exit 78);
  - its cookies are `vbn_session`, `vbn_login`, `vbn_recover` and `vbn_recovery`, without
    `Secure` nor the `__Host-` prefix (Safari refuses a `Secure` cookie on `http://localhost`),
    still `HttpOnly` and `SameSite=Lax`;
  - the footer of every page says the instance answers on this computer only.

  Nothing changes for an instance without the key.

### Changed

- **Base image**: `node:26.13.1-bookworm-slim` pinned to its rebuilt digest (Debian updates), for
  the gateway and the OAuth broker.

## [2.0.0-alpha.30] - 2026-11-23

### Highlights

What an operator or a plugin author reads first; every point is detailed below.

- **The interface wears Trace, Vaubaan's design system**: the bastion mark, one blue accent, the
  four rows of risk as pills from green to plum, input errors in ink, red kept for what was
  refused or stopped.
- **A mission carries several accounts of one service**, each call run with the account holding
  the resource it names.
- **Roll back a plugin from its row**, to the version it ran before.

### Changed

- **The web interface is drawn on Trace, the design system shared with the site**
  (ADR design-system-on-shadcn-shared-by-the-app-and-the-site). Every colour, size and radius
  comes from one token sheet; the components are rebuilt on shadcn/ui primitives (Radix for the
  dialog and the menu) behind the same names. What a person sees:
  - the Trace mark (a bastion seen from above, a V) in the side navigation, the sign-in and
    refusal pages, the browser icon, the home-screen icon and the notifications;
  - one accent, blue `#2F55C7`, for the primary action, links and what waits for an answer; the
    sky blue and the amber are gone, and no orange or yellow is left anywhere;
  - the four rows of risk as pills of one shape, from green to plum, with no gauge; trust levels
    in ink;
  - an input error, a dialog's error, a draft's problems and a failure are said in ink with an
    alert glyph, the field outlined in ink; red stays for stopped, refused and limit reached, and
    for danger words;
  - while a dialog is open the page behind it is hidden from assistive technology, and the "···"
    menu no longer blocks the page.
- **The demo sign-in page** used by the walkthrough loses its orange banner for the palette's
  quiet accent band.

### Added

- **A mission carries several accounts of one service.** Two GitHub repositories, each with its
  own token, go in one mission: a call runs with the account holding the resource it names, judged
  and counted in that account's sets, and its audit line names that account. `tools/list` shows the
  service once; the git remote reaches each repository at its own URL with the same key. A call
  that names no resource (a list, a search, a creation) names its account with the optional
  argument `vaubaan_account`, which `tools/list` adds only then. Without it, or naming resources
  of two accounts, the call is refused with the new code `account-ambiguous`, which lists each
  account and its resources: the gateway never picks one.
  `vaubaan` plugin 0.5.2 drops the former rule from `preview_policy`.
- **Roll back a plugin from its row.** Administration › Plugins offers **Roll back to x.y.z** on a
  plugin's row, to the version it ran before, behind one confirmation that names the permissions
  that version does not know; nothing to type, even for a version not signed by Vaubaan, since it
  already ran here. The "Kept versions" list is gone.

### Fixed

- **The plugin kit installs from npm.** `publish-plugin-kit.yml` staged a package with
  `npm stage publish --workspace`, which sent the registry the repository's manifest, read before
  `prepack` rewrites it: `npm install @vaubaan/plugin-cli` (0.2.0, 0.3.0) or
  `@vaubaan/plugin-sdk` (1.0.0, 1.1.0) failed on `@vaubaan/shared`, which is not published. The
  job now packs the tarball, refuses one that still names a workspace dependency, and stages it.
  The tarballs themselves were right. `@vaubaan/plugin-sdk` 1.1.1 and `@vaubaan/plugin-cli` 0.3.1,
  the same code, are the first to install.

- **The account connected in place of a disconnected one takes the repository's calls.** In a
  mission that still carries the disconnected account, both held the same repository and every
  call naming it, git included, was refused `account-ambiguous`; the account that still serves
  the mission now takes them.
- **Administration › Plugins no longer offers "Update to" the version a plugin already runs**, as
  it did after an update made since the last read of the versions feed, nor a downloaded version
  older than the running one.

## [2.0.0-alpha.29] - 2026-11-22

### Highlights

What an operator or a plugin author reads first; every point is detailed below.

- **A security review closed three serious paths**: a stolen session can no longer enrol a second
  factor and open a fresh session, a plugin can no longer reach the instance's own network
  (`plugins.private_hosts` lists the hosts it may), and the catalog's signing job never runs
  plugin code. Upgrade.
- **The plugin SDK is 1.0**: a stable contract under semver, with builds and gateways of either
  side of 0.9.4 / 1.0 loading each other. Plugins pinned from an SDK before 0.9.4 are refused:
  rebuild them.
- **Stricter permissions in GitHub, Supabase and SSH**, and a mission an agent issues never
  outlives the mission that issued it.
- **Plugin versions come from the catalog's index** and activate without a restart.
- **Updating plugins is one click per plugin, or one for all**: Administration › Plugins lists
  what runs, each update behind one confirmation with nothing to type, and the catalog has a page
  of its own. The pages of Settings are listed under its entry in the side column.

### Plugin SDK

- **1.0.0 — the 0.9.4 contract made stable** (ADR plugin-sdk-1-0-keeps-the-0-9-4-contract): from
  now on a break of the contract or of an export is a major. A build declares
  `sdkBuildRange(SDK_VERSION)`, `^0.9.4 || ^1.0.0`, so a gateway still on 0.9.4 loads it, and a 1.x
  gateway runs the `^0.9.4` builds of the catalog. Removed: the `@deprecated` `ConnectionContext`,
  `ClassifyConnection`, `ProviderPlugin`, `ProviderLabel`, `providerForTool`, the kit's
  `connection` (write `account`), the reading of a catalog's `provider:` and of a pin built before
  0.9.4 (both refused: rebuild the plugin). `@vaubaan/plugin-cli` 0.2.0 writes that range.
- **1.0.0 — helpers the plugins wrote alike**: `pathIdent` and `PATH_IDENT` (an identifier placed
  in a URL path), `queryString` (`undefined` and `null` skipped, a space is `%20`) and
  `argumentTypeIssue` (a tool's argument against its schema property: type, `nullable`, `enum`,
  bounds, item type). Cloudflare DNS 4.0.1, Fly 0.4.1, Google Calendar 0.4.1, Miro 0.5.2, Outlook
  0.1.1, Resend 0.6.1, Stripe 0.5.1, Supabase 6.1.1, Upstash Redis 4.0.1 and Vercel 4.2.3 use
  them: Miro now also refuses an argument outside its schema's `enum` or bounds, and Google
  Calendar and Outlook encode a space in a query as `%20`.
- **The same ten plugins rebuilt to declare `^0.9.4 || ^1.0.0`**: Cloudflare DNS 4.0.2, Fly 0.4.2,
  Google Calendar 0.4.2, Miro 0.5.3, Outlook 0.1.2, Resend 0.6.2, Stripe 0.5.2, Supabase 6.1.2,
  Upstash Redis 4.0.2 and Vercel 4.2.4. The previous patch was built by the catalog's former
  toolchain, which wrote `^1.0.0`: a gateway still on SDK 0.9.4 refused it.
- **`@vaubaan/plugin-cli` builds and packs under plain Node again** (the catalog's toolchain runs it
  that way): `build`, `pack` and `deploy` no longer load the SDK's root, `try` is loaded when it
  runs, and the SDK's version comes from the new `@vaubaan/plugin-sdk/version` subpath.

### Added

- **`vaubaan.com/.well-known/security.txt`** (RFC 9116): the private reporting channel, where a
  researcher's tools look for it first.
- **A plugin version is activated without a restart.** Activating a newer (or a kept) version of
  an installed plugin runs its trial at once in the running instance: the next call of that service
  runs the new version, the sessions of every other service go on, and a call already running
  finishes on the version it started with. A version that fails its trial is never served: the
  previous one keeps serving and Administration › Plugins shows why. Plugins the image or the
  operator's plugins directory provide, and `plugins.safe_mode`, keep the trial at the next start.
- **Plugin versions are read from the catalog's index.** The versions check reads the catalog's
  `index.json` beside the versions feed: a plugin version the catalog published is offered at the
  next check, with its service's name, without a gateway release nor a site deployment. When the
  index cannot be read, the feed names the plugins as before.

### Changed

- **Administration › Plugins lists what runs and updates it in one confirmation.** Only the plugins
  this gateway runs are listed. A plugin behind the catalog, or with a Vaubaan-signed version
  already downloaded and waiting, shows **Update** on its row; one dialog, with nothing to type,
  downloads the version if needed, checks its signature and starts it on trial. **Update all**
  does every plugin behind at once and names any that failed. A plugin installed here shows
  **Stop** behind the same dialog. The catalog's other plugins, the archive upload and the trusted
  signers moved to **Browse the catalog** (`/admin/plugins/catalog`). A version not signed by
  Vaubaan still asks for its plugin's id typed (ADR plugins-activated-by-an-administrator-on-trial,
  amendment 2026-11-22).
- **The pages of Settings are listed under its entry in the side column**, as soon as one is in
  Settings, instead of a row of tabs above the page; a narrow window or a phone keeps them above
  the page.
- **Miro (plugin 0.5.1): the tool list captured again.** Miro's descriptions of five tools are
  today's. Its new `content_search` is left out: it searches every board, space and call recording
  the person can open, beyond the mission's boards (agents keep `list_boards`). Tables, prototypes
  and blog posts stay modelled: Miro lists them only for a team that has those features, and the
  capture script now keeps a tool a team does not list (`--drop-gone` to remove one).

### Fixed

- **GitHub (plugin 5.4.1): an empty initial commit pushed to an empty repository goes through.**
  A project prepared on a new repository commits nothing (`git commit --allow-empty -m "Initial
commit"`) and pushes `main`. Its tip holds git's empty tree: the review counts no file without
  asking GitHub to list that tree, so the push no longer depends on that answer. Gateways whose
  GitHub plugin is older than 5.3.1 still refuse this push as "no history in common with main":
  update the plugin.

- **Vercel (plugin 4.3.0): an agent finds the projects of its mission.** Found in dogfood: with
  three Vercel projects in a mission, an agent spent twenty minutes looking for one.
  `list_projects` answered `[redacted by Vaubaan]` (Vercel's MCP server now wraps every answer in
  `{ "result": … }`); it now lists the mission's projects of the account, id and name, and says the
  others are left out. `projectId` takes a project's id or its name, and a refusal names the
  mission's projects. Every tool that needs a project declares `projectId` (`get_deployment` and
  `get_deployment_build_logs` did not), and no tool asks for `teamId` any more: the account's team
  is the one sent. `get_project`, `list_deployments`, `get_deployment` and
  `get_deployment_build_logs` read Vercel's REST API in both modes: the MCP server had dropped the
  build logs ("Tool not found") and renamed `get_project`'s argument.
- **The same in Railway, Cloudflare DNS, Upstash Redis and Supabase.** Each list tool answers
  the mission's resources only and says the others are left out: Railway 6.1.0 `list-projects`
  and Cloudflare DNS 4.1.0 `list_zones` from the gateway's resources (Cloudflare's filtered one
  20-zone page and could miss a mission zone; `page`/`per_page` are gone), Upstash Redis 4.1.0
  `list_databases` filtered to the mission. `projectId`, `zone_id` (a domain, case-insensitive),
  `databaseId` and Supabase 6.2.0's `project_ref` (`Organization / project`) take a resource's id
  or its exact name; the request carries the id, a shared name asks for the id, and every refusal
  names the mission's resources. Railway's `accept-deploy` declares `projectId`, and its
  account-level tools refuse one instead of forwarding it unread.
- **Supabase (plugin 6.3.0): `list_projects` lists the projects of the mission.** Found in
  dogfood: an agent had to read a database and no tool named its project; Supabase was the one
  plugin of the five without a list tool. `supabase__list_projects` answers the mission's projects of
  the account (ref, name, environment, region, URL) from the gateway's resources, without a request,
  and says the others are left out. Every project refusal now points to it.
- **Plugin SDK: a tool the upstream server no longer has says so.** `callUpstreamTool` turns a
  "tool not found" JSON-RPC error into `UpstreamToolMissing` (still an `UpstreamProtocolError`),
  whose message names the plugin as behind the service.
- **A rate window counts an action recorded late in its place.** Two calls timed before either
  reached the budget could record their actions out of order: the earlier one then stayed in the
  window past its time and the announced wait was wrong.
- **A large audit purge no longer holds the calls back.** The retention purge deleted every
  expired entry in one transaction, under the write lock every allowed call needs to append its
  own: it now goes by batches of 5 000, letting the calls in between.
- **A service's error text no longer hands the agent the account's secret.** A service that echoed
  the token, password or key it was sent in its error message had that message relayed to the
  agent as is; every secret value of the credentials the call used is now replaced by
  `[credential]` first.
- **Plugins reach the public internet only, unless the operator lists a host.** A service whose
  address the person types (CalDAV) could be pointed at the instance's loopback or network, and
  the connect page told the outcomes apart. The `fetch` plugins receive now refuses every address
  that is not public, checked on each socket and redirect, unless `plugins.private_hosts`
  lists it (host names, addresses, CIDR ranges). **Action for operators** reaching an internal
  CalDAV server or self-hosted API: list it in `plugins.private_hosts`.
- **GitHub: Read no longer searches beyond the mission's repositories** (plugin 5.4.0, catalog
  16). `search_code` and `search_issues` reach every repository the account sees, and the Read
  macro-action ticked them: a mission on one repository could read another's code with a `repo:`
  query. The global search is now a macro-action of its own, Search everywhere. Missions issued
  before keep the permissions they list.
- **Supabase: setting a user's password, email, phone or app metadata is a permission of its own**
  (plugin 6.1.0, catalog 10). `update_user` with a password signs in as that user, as a sign-in
  link does, and was priced as an ordinary user edit. It now also needs
  `supabase.auth.user-credential-write`. A signed URL lives at most a day (`expires_in` above
  86400 is refused).
- **SSH: more secret paths are marked** (plugin 2.0.6): `/run/secrets`, `/var/run/secrets`, shell
  histories, Terraform states, `~/.azure`, `~/.vault-token`.
- **The plugin signature is checked more strictly.** A Sigstore bundle signing a DSSE envelope is
  refused (only a signature of the manifest itself counts); the certificate's issuer and
  repository are read from the parsed certificate, never searched for in its bytes; an archive
  file named like a signature is hashed in the manifest unless it is the root's own signature; and
  the versions feed can no longer offer a plugin version below the one this release knows.
- **A mission an agent issues never outlives the mission that issued it.** `vaubaan__issue_mission`
  refuses an end later than the calling mission's, or none when it has one
  (`outlives-calling-mission`; plugin vaubaan 0.5.1): a stolen key can no longer mint missions that outlast it.
- **A password reset ends every open session**, and a recovery code is spent once even when
  posted twice at the same instant. The codes of the second factor have their own rate windows:
  anonymous password posts filling theirs no longer stop a person typing their code.
- **Git: a gzip-compressed fetch request is read like any other.** A compressed protocol v2
  `ls-refs` was relayed raw, so its answer listed other missions' pending `refs/vaubaan/*`; it is
  now inflated (at most 16 MiB) and filtered.
- **An enrolment begun in Settings no longer opens a session.** A session cookie could be turned
  into a fresh session through the sign-in route of the second factor, passing the "recent
  sign-in" check of the master-key download. Replacing a second factor now also needs a session
  opened in the last ten minutes.

- **Vercel: an account scoped to one project reads its project and deployments** (plugin 4.2.2).
  Vercel's MCP server rejects a project-scoped token (`401 invalid_token`), so every rewrapped tool
  of a "One project" account failed. `get_project`, `list_deployments`, `get_deployment` and
  `get_deployment_build_logs` now go through the REST API for such an account, with the same
  names, schemas, classification and redaction; the other rewrapped tools are refused before any
  request, saying a team account runs them. `get_firewall_config` on a project without a firewall
  configuration (`404 Config not found`) answers an absent configuration instead of an error.
- **Vercel: a token scoped to one project connects again** (plugin 4.2.1). Vercel answers
  `404 Token not found.` when a project token asks for its own description
  (`GET /v5/user/tokens/current`), and the check read it first: every "One project" account
  failed at paste with a bare 404. The check now reads the project first, then the expiry, unknown
  for such a token.

## [2.0.0-alpha.28] - 2026-11-19

### Fixed

- **An instance on Fly or Railway starts again.** Since 2.0.0-alpha.27 the image compiles no
  service plugin, yet the start refused a self resource of a plugin not installed yet: every
  instance on Fly (`fly:$FLY_APP_NAME`, always added) or Railway (`railway:$RAILWAY_PROJECT_ID`)
  stopped with `'fly' is not a registered plugin id`, and so did installing any plugin at run time
  on an instance whose `self_resources` named one not installed. A self resource of a plugin the
  catalog offers is now accepted; it protects the resource from the moment the plugin is
  installed. An entry of a service the catalog does not offer still stops the start.
- **`plugins.enabled` naming a catalog plugin no longer stops the start.** Since 2.0.0-alpha.27
  the image compiles no service plugin, yet the start refused an id of `plugins.enabled` that was
  not installed yet (`'<id>' is not a plugin of this instance`): an instance upgraded with
  `VAUBAAN_PLUGINS_ENABLED=github` did not start, before the plugin its accounts need could be
  installed from the catalog. An id the catalog offers is now accepted and installed when first
  needed; an id the catalog does not offer still stops the start.

## [2.0.0-alpha.27] - 2026-11-19

### Changed

- **The image ships no service plugin.** Only the management plugin and `ssh` are compiled into
  the server; every other plugin comes from the catalog: installed when a person first connects
  its service, by an administrator, or pinned by the operator. A plugin fix is a catalog release,
  never a gateway release. On upgrade, a plugin the instance's accounts need is installed from the
  catalog at the first start, at the version this release knows (pinned by its sha256 and checked
  against the catalog's signature); without the catalog, the start stops naming it — pin the
  catalog's archive in `plugins.dir`.

### Removed

- The socle of 2.0.0-alpha.26 (catalog archives preinstalled in the image) and the per-plugin
  images `ghcr.io/vaubaan/plugin-<id>` with their `plugin-<id>-v<version>` tags: a pin is now a
  catalog archive unpacked (deploy/README.md, "Pin a plugin").

### Added

- **A plugin installs itself when a person first connects its service.** The connect picker also
  offers the catalog's plugins the instance does not have; choosing one asks to "Install and
  connect": the gateway downloads the catalog's version, keeps it only signed by Vaubaan, and loads
  it at once — no restart — for everyone on the instance. Any signed-in person may; the
  installation is audited. A plugin `plugins.enabled` does not name is refused.

## [2.0.0-alpha.26] - 2026-11-18

### Added

- **Install a plugin from the catalog in one click.** Administration › Plugins offers each plugin
  the versions feed says is behind, and each catalog plugin the instance does not have, with an
  "Install" button: the gateway downloads the version's archive from the catalog
  (`vaubaan/gateway-plugins` releases), keeps it only if it carries the catalog's signature and is
  that plugin at that version, and leaves it pending for an administrator to activate. The
  download is audited with where it came from. An upload of an id the versions feed names (a
  catalog plugin, shipped in the image or not) now needs the catalog's signature too.
- **Administration › Plugins says more before an activation.** The activation page names the
  active missions on the service, each linked; a kept version built for another SDK than this
  gateway's is shown with the reason and cannot be activated (its trial would fail); with
  `plugins.safe_mode` on, the page says installed versions are not running.
- **The image runs its default plugins from the catalog's signed archives.** The image build
  downloads the versions `deploy/socle.json` lists (the socle), each pinned by its sha256; at every
  start the gateway checks each archive's files and the catalog's signature, offline, and runs it in
  place of the compiled copy of that same version. An archive that does not verify is logged and
  the compiled copy runs. 19 of the 21 plugins come from the socle (`vaubaan` and `ssh` stay
  compiled).

- **A plugin author starts a project in one command.** `vaubaan-plugin init <dir> --id <id>`
  writes a standalone plugin project, outside the gateway's repository: the template plugin
  renamed to the id, its tests passing before any change (`npm run check`), and the instructions
  and skills a coding agent follows to model the service, write its risk catalog and classifier,
  and ship it. `vaubaan-plugin try <tool> [args]` decides one call without a gateway: the slices
  the classifier emits, the risks they touch and their gates under a sample mission, and the
  decision (exit 0 only when allowed). `vaubaan-plugin deploy --gateway <url>` hands the built
  archive to a gateway through its MCP door, with the token of a mission an administrator issued
  with "Install plugins" (`VAUBAAN_MISSION_TOKEN`), and prints where to activate it; it never
  activates. `vaubaan-plugin submit` declares the project's pushed commit to the public catalog
  (vaubaan/gateway-plugins) and opens the pull request with `gh`; `--dry-run` only prints the
  declaration. `@vaubaan/plugin-cli` and `@vaubaan/plugin-sdk` are ready for npm, published by
  `publish-plugin-kit.yml` through npm trusted publishing (no token), each version tried first
  outside the repository the way an author installs it.

- **An administrator installs a plugin from Administration › Plugins.** Upload the archive
  `vaubaan-plugin build` writes (`.tgz`, now packed beside its folder): it is checked without
  running any of its code and stays inert. Activating it, by typing the plugin's id after reading
  the permissions it adds or deprecates, takes effect at the next start, **on trial**: a version
  that does not load, or whose own examples do not classify, gives way to the previous one and the
  instance starts. An administrator goes back to a kept version (the active one, two previous, and
  the image's), refuses a pending one, lets a plugin follow the image again, and restarts the
  instance (exit 75, for the supervisor). Every act is audited. Archives live beside the store
  (`<data dir>/plugins/<sha256>`, migration 0041) and are checked against their manifest at every
  start. Until signatures are verified, only the ids of the new `plugins.allow_unsigned` can be
  installed, never an id of the image. `plugins.safe_mode` starts without any installed plugin.
  A mission keeps saving a permission only a kept newer version knows.
- **An agent hands over the plugin it built (plugin `vaubaan` 0.5.0).** Two tools join the
  platform management mission, in a new macro-action **Install plugins**:
  `vaubaan__upload_plugin` (risk `vaubaan.plugin-upload`, asks first at Careful) uploads an archive,
  which stays pending and answers the address where an administrator activates it, and
  `vaubaan__plugin_status` (risk `vaubaan.plugin-read`) lists the plugins the instance runs and every
  installed version. Both are refused (`administrator-only`) unless the mission's creator is an
  administrator; no tool activates, rolls back or removes a plugin. A platform mission issued
  before gains them only when its creator edits it.
- **A plugin is signed with a company key.** `vaubaan-plugin keygen` makes an ed25519 key pair,
  `vaubaan-plugin sign <archive> --key <file>` writes `vaubaan-manifest.json.sig.json` (the
  signature of the manifest, named by the key's id) and packs the `.tgz` again, and
  `vaubaan-plugin pack` packs a folder once a signature was added beside its manifest. The format
  is `@vaubaan/plugin-sdk/archive`'s.
- **The gateway verifies who signed a plugin.** An archive of the catalog,
  [vaubaan/gateway-plugins](https://github.com/vaubaan/gateway-plugins), is signed keyless by its
  release workflow and verified **offline** against the Sigstore trusted root this release embeds:
  the certificate must name that workflow on main, GitHub's issuer and the catalog repository's
  id, compared exactly. Such an archive is shown "signed by Vaubaan" and may replace a plugin of
  the image. A company key's signature counts once an administrator trusts it under
  Administration › Plugins › Trusted signers (typed name, every administrator notified, audited);
  a removed signer turns away what it signed at the next start. An unsigned archive installs only
  for an id `plugins.allow_unsigned` names, never for an id of the image. The versions feed
  compares only what Vaubaan signed. Migration 0042 (`plugin_signers`).

### Fixed

- An uploaded archive refused at upload no longer deletes the folder of an installed version
  with the same bytes.

- **GitHub (plugin 5.3.1): the first push to an empty repository goes through.** A repository
  created without a README has no branch, yet GitHub names a default branch; the review compared
  the push with that missing branch and refused it ("no history in common with main"). With no
  branch at GitHub, a new branch is now reviewed as a creation: every file of its tip and every
  commit of its history (at most 100 commits and 299 files; beyond, push an earlier commit first).
  A push whose history shares nothing with an existing branch is still refused, and the refusal
  now says what to do: fetch the branch and rebase onto it.

### Changed

- **Base images** `node:26.13.1-bookworm-slim` and `caddy:2.11.9-alpine`, each pinned by its
  multi-architecture digest.

## [2.0.0-alpha.25] - 2026-11-17

### Added

- **GitHub (plugin 5.3.0): `github__update_issue` edits an issue's title, body or type.** An absent field is left
  unchanged, an empty body clears the description, `type: null` removes the issue type. It
  answers the issue as it now reads, type included (GitHub ignores a type change without push
  access). New risk `github.issue-write` (slice `issue[N].edit.W`), in the macro-action `propose`
  (catalog version 15). Token permission: Issues (read and write), already asked. Missions issued
  before gain it only when their creator edits them.
- **A plugin is written and built outside this repository.** `npm pack` of `@vaubaan/plugin-sdk`
  now carries `@vaubaan/shared` and `@vaubaan/policy-engine` inside it, so the tarball installs in
  an empty directory and a plugin compiles and runs its tests against it. A new package,
  `@vaubaan/plugin-cli`, builds a plugin's archive (`vaubaan-plugin build`) under the plugin's own
  name and licence, with `vaubaan-manifest.json`, the sha256 of every file; the repository's
  plugin bundles are built by it too. Neither package is published yet.

### Security

- **Next.js 16.4.6** (from 16.4.3), for GHSA-mfr8-8qww-v76h (moderate: information disclosure
  across root params through `unstable_cache()` and `'use cache'`). The gateway and the website
  use neither, so no instance was exposed; `next build` refused to run on the affected version.

## [2.0.0-alpha.24] - 2026-11-16

### Added

- **An agent renames and edits missions (plugin `vaubaan` 0.4.0).** Two tools join the platform
  management mission: `vaubaan__rename_mission` (risk `vaubaan.mission-rename`) and
  `vaubaan__edit_mission` (risk `vaubaan.mission-edit`), both in **Prepare missions**. At Careful a
  rename runs freely and an edit asks the person first, like issuing. An edit is the creator's own
  "Edit mission": same key, one version in the History marked as made by the calling mission,
  within the creator's authority and refused whole beyond it. `vaubaan__preview_policy` takes an
  optional `mission_id` to preview an edit, and `vaubaan__list_my_missions` with `mission_id`
  answers the mission as a `draft` to edit. A mission never renames nor edits itself, and an edit
  never adds a Vaubaan account. A platform mission issued before gains these risks only when its
  creator edits it.

### Changed

- **A mission's keys come first, with every act on a key.** The section "People and keys" is
  now **Keys** and sits before the permissions. Its creator's one entry is **Add keys**: one
  dialog to add a teammate (a person who signed in; they generate their own key) or to create
  a machine key (named, shown once). Generate, replace and revoke your key are on your row; the
  "···" menu keeps activity, duplicate, leave and stop. The post-issuance page's "Add teammate"
  and "New machine key" open that dialog on the mission page; old `#people` links still land.
- **The "···" menu is visible.** Its button is drawn like its neighbours (bordered, same size),
  on every page, in both themes.

### Fixed

- **One Vaubaan account per person, held by the store.** Two connects at once could store two
  Vaubaan accounts for one person; the store now refuses a second one whatever path writes it,
  and connecting again still hands back the account the person holds. **Operators: this release
  carries migration 0040 (schema 40)**, applied at boot. On an instance that already holds such
  duplicates, it keeps each person's oldest active Vaubaan account and disconnects the others
  before creating the index. Their missions are not moved: the disconnected account's part of
  each is lost, as after any disconnect, and a platform management mission that held only that
  account stops serving until its creator edits it onto the kept account or issues a new one.
  Each disconnect is in Activity, by "A gateway upgrade", naming the kept account and the
  missions concerned. Instances without duplicates see no change.

## [2.0.0-alpha.23] - 2026-11-16

### Changed

- **A lost account says so in its own card, and its creator removes it.** When an account of a
  running mission no longer serves it (disconnected, an access withdrawn), the mission page no
  longer shows a banner: the account's card turns red and folds to one line ("“vps-rp-skills”
  was disconnected by its owner; calls through it are refused."), its details one click away.
  Edit mission now shows that card with **Remove from mission**; saving is an ordinary edit,
  one version in the History. Nothing removes or hides a lost account on its own, and
  restoring a version neither brings a removed one back nor takes a lost one out.
- **GitHub 5.2.0: one repository per account, named on the connect form.** A fine-grained
  token reads every public repository and GitHub cannot list a token's own grant, so the form
  now asks the repository (`owner/repo`); the check at paste opens it (a 404 is refused) and
  discovery answers that repository alone. Accounts connected before keep the former listing
  until they are reconnected with their repository. A mission holds one account per service,
  so one GitHub repository per mission.

### Added

- **GitHub Projects plugin** (`@vaubaan/plugin-github-projects` 0.1.0): one organization
  project per account, with a fine-grained token; read the board, add cards, change their
  fields, remove them, create fields and views. Macro-actions `read`, `track`, `remove`,
  `shape`.
- **Notification "an account no longer serves your mission"** to the mission's creator, on
  their channels (Web Push, messaging addresses, mail), when someone else's act took the
  account from a mission that keeps running.

## [2.0.0-alpha.22] - 2026-11-15

### Added

- **Activity's Overview, and the bytes of every forwarded call** (spec §4.2 Activity, §8).
  `/activity` is now the Overview, first tab before the Record and the Timeline (an older
  `/activity?<Record filters>` address still opens the Record). Per mission of the
  Timeline's scope, over today, 7 or 30 days: calls allowed and refused, requests waiting,
  bytes sent and received; behind a disclosure, the requests per account, the use per action
  in the current period and the key holders with their share; above them, what stops working
  within 7 days (a mission's end, a pasted key's end, an account its service refused), each
  linked to where it is fixed. Every number opens the Record or the Timeline filtered on it.
  The pipeline now counts the bytes of a forwarded call (MCP: arguments and result as JSON;
  git: the relayed request and pack of a fetch, the pack of a push). Migration 0038 adds
  `audit.request_bytes`, `audit.response_bytes` (nullable, older entries stay empty) and a
  covering index for the Overview.
- **The History of a mission, and restoring a version** (spec §4.2 "History"). Every change
  of a mission's configuration — issuance, edit, permission request accepted, created
  resource joined, future resources joining or leaving, gate and limits, a claim's new end —
  writes one immutable, numbered version (author, cause, the whole configuration, what
  moved). The mission page lists them newest first, with what changed one click away; the
  creator restores a past version at once, as a new version, bounded by their authority
  today (what they no longer hold is left out and said). Keys, teammates and counters are
  not part of a version. Versions are kept as long as the mission, never by the audit's
  retention. Migration 0039 adds `mission_versions` and writes every existing mission's
  version 1 from its current state. `POST /api/missions/:id/versions/:number/restore`.
- **Accounts refresh themselves.** Every active account (and any a running future set
  depends on) refreshes its resources and its key's rights once per
  `accounts.refresh_interval` (new key, default `1h`, `15m` to `24h`, `0` turns it off;
  `VAUBAAN_ACCOUNTS_REFRESH_INTERVAL`), each at its own slot of the interval, one after the
  other, a failure backing it off 1, 2, 4 then 8 intervals. The account page, the Accounts
  list and the mission form also refresh, in place, the accounts last refreshed more than
  15 minutes ago (`POST /api/accounts/refresh`). A refresh is audited only when it changed
  something. "Updated 12 min ago" replaces "Found".

### Changed

- **The Reference of a service is its plugin page.** The gateway's `/reference/<id>` renders
  the same page the site shows at `/plugins/<id>`, from one shared package
  (`@vaubaan/plugin-page`, ADR service-page-is-one-shared-package), built from the plugin
  this instance runs (bundled or pinned), its links under `docs.url`; a strip above it gives
  the version, a pinned tag, the validation badge and the git remote. Anchors `#risk-<id>`
  and `#macro-<id>` stay.
- **The (i) explains where you are, in a hint.** The (i) beside a page title or a concept no
  longer opens the docs in a new tab: it shows a small popover (on hover or focus, pinned by
  a click or a tap) with one to three sentences of context and a "Documentation ↗" line,
  the only way out to the docs.

### Breaking

- **Provider is service, in the code, the store and the protocol; the sign-in provider says
  so** (ADR one-word-per-thing-account-service-plugin, rename R2). GitHub, Vercel or Gmail
  is a service everywhere a person, an agent or an integration reads it; provider is left to
  the sign-in provider people sign in through and to the OAuth provider of an OAuth broker.
  Old → new:
  - plugin `vaubaan` 0.3.0, `vaubaan__get_catalog`: argument `provider` → `service`; its answer’s `provider`,
    `provider_label` → `service`, `service_label`; refusal `unknown-provider` →
    `unknown-service`, its list `providers` → `services`;
  - `vaubaan__list_my_accounts`: each account’s `provider`, `provider_label` → `service`,
    `service_label`;
  - `vaubaan__preview_policy` and `vaubaan__issue_mission`: an account named by `provider` →
    `service`; issue code `duplicate-provider` → `duplicate-service`; `uncovered[].provider`
    → `service`;
  - the execution door’s catalog (`tools[].provider`, `accounts[].provider`) → `service`;
  - an account’s fields `provider`, `provider_label`, `provider_icon`, `provider_grant` →
    `service`, `service_label`, `service_icon`, `service_grant`; an approval’s
    `provider_pages` → `service_pages`;
  - connect errors `provider-unknown`, `provider-denied`, `provider-unreachable`,
    `provider-mismatch` → `service-…`; a share’s `provider-unknown` → `service-unknown`; the
    v4 import’s `provider-not-shipped` → `service-not-shipped`;
  - sign-in errors `provider-unknown`, `provider-disabled`, `no-local-provider` →
    `sign-in-provider-unknown`, `sign-in-provider-disabled`, `no-local-sign-in-provider`;
    the forms of Settings › Sign-in, People and the recovery page post `sign_in_provider_id`
    / `sign_in_provider`;
  - plugin SDK 0.9.4: `ServicePlugin`, `ServiceLabel`, `serviceForTool`, the catalog and data
    model’s `service`, a slice’s and a resource’s `service`, the token expiry
    `service-reports`. `ProviderPlugin`, `ProviderLabel` and `providerForTool` stay as
    deprecated aliases until 0.10, a catalog that still writes `provider:` loads, and a
    plugin pinned from an earlier SDK is read in the new words (`fromLegacyPlugin`). The
    OAuth broker’s `broker: { provider }` keeps its name: it is the broker protocol’s.

  Store migration 0037 renames `accounts.provider` → `service`, `accounts.provider_grant` →
  `service_grant`, and the sign-in provider of groups, administrators, sign-in accounts and
  their links → `sign_in_provider`, in place; it rewrites the audit’s JSON snapshots (a
  service’s `provider…` → `service…`, a sign-in provider’s `provider` → `sign_in_provider`),
  the session events, the requests’ decisions and the web sessions (nobody is signed out).
  No id and no sealed byte changes. A backup written before the upgrade restores. The site’s
  `/docs/providers` is `/docs/services` (the old addresses redirect). Kept on purpose: the
  OAuth broker’s wire and its `providers` key, the retired keys `providers.<id>.*` and
  `VAUBAAN_PROVIDER_*`, and the telemetry payload, which never carried the word. No
  configuration key changes.

### Plugin SDK

- **0.9.4 — `ServicePlugin` and the word service** (ADR
  one-word-per-thing-account-service-plugin, rename R2): the plugin contract, its label, the
  registry's `serviceForTool`, the `service` of a catalog, a data model, a slice and a resource,
  and the token expiry `service-reports`. `ProviderPlugin`, `ProviderLabel` and
  `providerForTool` stay as `@deprecated` aliases until 0.10, the catalog loader reads a
  `provider:` key as `service:`, and `fromLegacyPlugin` reads a plugin of an earlier SDK in the
  new words both ways: a pin built against 0.9 loads as before.

## [2.0.0-alpha.21] - 2026-11-14

### Breaking

- **Connection is account, in the code, the store and the protocol** (ADR
  one-word-per-thing-account-service-plugin). The interface already said account; the tool
  names, refusal codes, API fields and audit acts an agent or an integration reads now say it
  too. Old → new:
  - tool `vaubaan__list_my_connections` → `vaubaan__list_my_accounts` (plugin `vaubaan` 0.2.0); its answer’s
    `lost_connections` → `lost_accounts`;
  - refusal codes `connection-unavailable` → `account-unavailable`, `connection-revoked` →
    `account-revoked`;
  - fields `connection_id` → `account_id`, `connections` → `accounts` (an issuance, a preview,
    `vaubaan__issue_mission`, the audit, the session events),
    `connection_ids` → `account_ids`, `connection_index` → `account_index`,
    `connections_added` / `connections_removed` → `accounts_added` / `accounts_removed`,
    `connections_unowned` → `accounts_unowned`; the resource scope `{ scope: 'connection' }`
    → `{ scope: 'account' }`;
  - preview and issuance issue codes `connection-unknown`, `connection-ambiguous`,
    `connection-unavailable`, `connection-personal`, `duplicate-connection`, `no-connection`,
    `unknown-connection`, `resource-not-in-connection` → the same with `account`; connect
    errors `connection-limit-reached`, `connection-unowned`, `connection-name` → `account-…`;
  - audit acts `connection-created`, `-reconnected`, `-refused`, `-transferred`,
    `-reassigned`, `-revoked`, `-default-env-set` → `account-…`; `mission-connection-lost` /
    `-restored` → `mission-account-lost` / `-restored`; object type `connection` → `account`;
  - sign-in: `local-account-created` / `-removed` → `sign-in-account-created` / `-removed`,
    their object `local-account:<provider>` → `sign-in-account:<provider>`; the pages
    `/account/create|reset|forgot` → `/sign-in-account/…` (the old paths redirect, so a link
    mailed before the upgrade still opens) and their forms post to `/api/sign-in-account/…`.

  Store migration 0036 renames the tables (`connections` → `accounts`, `connection_resources`
  → `account_resources`, `mission_connections` → `mission_accounts`, `local_accounts` →
  `sign_in_accounts`) and every `connection_id` column in place, and rewrites the stored acts,
  refusal codes and JSON snapshots to the new names: history reads with them. No id and no
  sealed byte changes: every credential still opens. A backup written before the upgrade
  restores. Kept on purpose: the callback `/connections/callback/<plugin>` registered at
  the services and the brokers, and the telemetry payload (`connection-revoked` and
  `connection-unavailable` still travel under those names). `limits.connections` and
  `VAUBAAN_LIMITS_CONNECTIONS` are read as `limits.accounts` / `VAUBAAN_LIMITS_ACCOUNTS`,
  with one warning at start. The sign-in provider kind stays `local`.

### Changed

- **No confirmation except before an irreversible act** (spec §4.2, owner decision
  2026-11-14). "Create mission" creates at once and shows the key: the recap of the explicit
  list is gone (the mission page shows that list read-only, the server checks it again).
  "Save changes" saves at once and lands on the mission page with its "Saved" callout: the
  before → after recap is gone. A permission request's editor saves without a review dialog;
  waiving or asking again the second factor of a sign-in provider and applying the
  configuration's admin rule post at once. Stopping, removing, replacing a key, disconnecting
  and finishing the setup are still asked first.
- **The mission form ticks no resource by itself unless the group holds one**; "Select all"
  ticks the others. Resources hidden from new missions are collapsed under "Hidden from new
  missions (n)" and never ticked — they were listed and ticked before, unlike
  `{ scope: 'all' }`.
- **GitHub 5.1.0: public repositories are discovered hidden from new missions.** A
  fine-grained token reads every public repository, and GitHub cannot list a token's own
  repositories: a public repository is listed hidden until the account's owner shows it
  (handbook providers/github, "Repositories outside the grant"). A resource the owner hid or
  showed keeps that choice across refreshes (store migration 0034, `hidden_edited`).

- **Agents prepare missions through a plugin, `vaubaan`, on the execution door; the
  management door, its OAuth authorization server, delegations and Settings › Connected
  apps are retired** (ADR platform-management-is-a-plugin-on-the-execution-door). A
  person connects their Vaubaan account in one click, creates the platform management
  mission the account page offers (every macro-action at Careful) and gives its key to
  the agent, which calls `vaubaan__list_my_accounts`, `vaubaan__issue_mission` and the
  five others on `/mcp` — same arguments and answers as before, but for `issued_via`,
  which names the issuing mission. A mission never rotates nor revokes itself, and a
  mission it issues never holds a Vaubaan account. `/mcp/manage` answers 404 with a
  hint. Migration 0035 drops the OAuth tables and keeps every mission and its key; the
  `oauth.*` keys are ignored with one warning at start.

### Plugin SDK

- **0.9.3 — `AccountContext` and `ClassifyAccount`** (ADR
  one-word-per-thing-account-service-plugin): the context of `verify`, `discoverResources`,
  `refresh` and `revoke`, and the public fields `classify` receives, named after the account.
  `ConnectionContext` and `ClassifyConnection` stay as `@deprecated` aliases until 0.10, and
  the kit's `decide` still reads `connection` beside `account`: a pin built against 0.9
  loads and compiles as before.

- **0.9.2 — the credential kind `host`**: no field, nothing to paste or verify; only the
  gateway creates such an account, and a plugin declaring it is loaded bundled only (a
  pin declaring it is refused at boot). Nothing changes for a plugin that does not
  declare it.

- **0.9.1 — `Resource.hiddenByDefault?`**: a discovery's hint that the credential most likely
  cannot act on a resource; the host lists it hidden until its owner chooses (ADR
  connect-driver-and-resource-curation, amendment 2026-11-14).

## [2.0.0-alpha.20] - 2026-11-13

### Plugin SDK

- **0.9.0 — the risk vector has five facts; a minor because the catalog loader refuses
  what 0.8 accepted** (spec gateway-risk-model §4.2, ADR
  macro-actions-and-trust-levels-prefill-the-policy, amendment 2026-11-13). A
  `persistence` key in a `vector` or a `vector_overrides` entry is an unknown axis, with a
  hint to remove the line; a pin built against 0.8 (`^0.8.0`) is turned away until it is
  rebuilt with its catalog's `persistence:` lines removed. `RiskVector` loses
  `persistence`. The test kit (`@vaubaan/plugin-sdk/testing`) exports `rowOf` and
  `reasonOf` in place of `tierOf`.

- **0.8.0 — the connect guide: menu paths and screenshots with their provenance; a
  minor because `definePlugin` now refuses what 0.7 accepted** (a malformed `path`, a
  screenshot without a source, a licence outside the allowlist, a step naming an
  undeclared file), and before `1.0.0` such a rule is a minor. A pin built against 0.7
  (`^0.7.0`, `^0.7.1`) is turned away until it is rebuilt (ADR
  plugin-contract-and-credential-spec, amendment 2026-11-13).
  - `GuideStep.path?: string[]`: the menus the person follows at the provider, in its
    own labels (1 to 8, at most 40 characters each); the sentence `do` no longer
    carries them. The connect page and the site draw them as highlighted chips.
  - `GuideStep.screenshot?` and `TokenGuide.screenshots?`: one picture of the hard
    screen, a `.png` or `.webp` in `docs/connect/` of the plugin folder
    (`GUIDE_SCREENSHOT_DIR`), declared with `source` (the https page it comes from, or
    `ours`), `licence` (`CC-BY-4.0`, `MIT`, `Apache-2.0` or `ours`: no NonCommercial, no
    NoDerivatives), `taken` (`YYYY-MM`) and `alt`; every declared file named by one
    step. `screenshotAttribution(service, screenshot)` derives the line under the
    image, the same on the site and the gateway.
  - `guideText(guide, alternatives?)` reads the paths too.

### Added

- **The connect guide, one declaration in three places** (website spec §2.3 item 7):
  the plugin page of vaubaan.com carries the whole guide in its section "Connecting
  an account" — the kind badge (1 of 3 · a key you create and paste, 2 of 3 · you
  sign in and allow the gateway, 3 of 3 · you sign in through an OAuth broker), the
  menu paths as highlighted chips, the screenshot of the hard screen with its
  provenance line, permissions, expiry and fields; `/docs/providers/<id>` now
  redirects there (`/plugins/<id>#connect`). The gateway's connect screen draws the
  same paths and screenshots, served from the plugin's folder, bundled or pinned
  (`GET /reference/<id>/connect/<file>`, signed-in users). Every guide step carries
  its menu path; Cloudflare DNS shows the Create Token form from Cloudflare's own
  documentation (CC BY 4.0). The plugin bundle carries `docs/connect/`.

### Changed

- **The gate of a permission comes from a decision tree over five facts; the severity
  word is gone** (spec gateway-risk-model §4.2, §4.6; ADRs
  macro-actions-and-trust-levels-prefill-the-policy and
  interface-redesign-vocabulary-and-design-system, amendments 2026-11-13). A permission
  sits in the first row its facts answer: irreversible → **Cannot be repaired**; costly
  to undo or unbounded cost → **Repairable, at a price**; secret or personal data, whole
  account or bulk, moderate cost, public → **Repairable, worth a look**; otherwise
  **Harmless**. The branch that decided is its reason, shown in quiet type. The gateway
  and vaubaan.com print the row and its reason where they printed low / medium / high /
  critical, order lists by row (the hardest to repair first, then catalog order), and say
  "the hardest to repair" where they said "the most severe". The five facts stay behind
  "why?" in the Reference only. The gates of each row at each trust level do not change.
  Every shipped catalog drops its `persistence:` lines (a new `catalog_version`, dated
  2026-11-13; no risk, pattern or macro-action changed).
- **Behaviour change of the pre-filled gates.** These lines move from row 1 to row 2, so
  a macro-action ticked at Careful now writes them `approval` (Trusting and Autonomous
  unchanged): Fly `machine-create`, `machine-power`, `volume-create`,
  `volume-backup-settings`, `volume-snapshot`, `ip-write`, `certificate-write`; Railway
  `deploy` (staging, preview, dev); SSH `exec-service-control`; Stripe `read-catalog`;
  Vercel `deploy` (preview, development), `fetch-deployment-url`, `firewall-write`,
  `firewall-rule-write`, `ip-rule-write`. `fly.scale` moves from row 2 to row 3: it now
  asks first at Careful and at Trusting. Missions already issued keep their explicit
  lines; only a newly ticked or re-ticked macro-action writes the new gate.
- **Context7: `query-docs` is a documentation read** (catalog_version 5): its vector was
  "irreversible" (the question cannot be recalled), which put a read in "Cannot be
  repaired" and left it out at Careful. It is now reversible, single, data, free,
  internal: it runs freely at every trust level; the disclosure of the question stays in
  its reason.
- **Management door: `get_catalog` answers `row` and `row_reason`** for each risk instead
  of `level` and `tier`; `trust_levels.*.gates` keeps its keys `'1'`…`'4'`, now rows. The
  `everything-i-hold-expanded` notice names the risk hardest to repair and the row-4
  risks running freely.
- **`/plugins.json`**: each permission carries `row` and `row_reason` (per environment in
  `env_variants` too) instead of `severity` and `tier`, and its `vector` has five facts;
  the worked mission's lines and left-out risks carry `row`.
- **The connect screen lists the permissions to tick without their tools**: each
  permission by name and access ("read and write" when any declaration writes), no
  longer "for <tools>". The tools stay in the plugin's declaration (coverage).
- **GitHub: the guide asks for the repositories the missions will use**, "Only select
  repositories", instead of "All repositories" (ADR
  one-place-to-authorize-services-token-first, amendment 2026-11-13). The other guides
  keep their wide grant until reviewed.
- **vaubaan.com plugin pages in the "Atlas" layout** (website spec §2.3): ten sections,
  each heading a fixed template over plugin fields. **The model** draws the plugin's data
  model as nested boxes — the account, each plane, the resource entity highlighted, the
  entity carrying the environment, cardinality marks, entities no tool touches dashed, each
  description behind an (i) — with the Account / Resource / Environment callouts.
  **Macro-actions** are cards. **The map** puts every permission in its row of the tree
  by macro-action, with a trust-level toggle (Careful ×1 / Trusting ×3 / Autonomous ×10)
  and, where the data model carries an environment, an environment toggle: each cell says
  yes / ask me / no and the quota a day, an environment the catalog refuses reads "no ·
  never on prod", dashed. **A few calls** shows one declared example per macro-action and
  the first refused at Careful. Tools sit in a scrolling box; the connect guide shows a
  key's alternatives (Vercel: team or one project) as a toggle, each with its own steps
  then the shared ones, and the grants as "Permission at <service> · Access". All toggles
  are CSS-only radio groups: every state is in the HTML. Gone: the worked mission, the
  per-macro-action tables, the fact chips. The Markdown twin follows the same order (the
  model as an outline, the map as one list per row with every level and environment).
  `/plugins.json` adds `data_model`, `environment` and each way's `alternatives`; a
  way's `steps` are now the guide's shared steps only.

## [2.0.0-alpha.19] - 2026-11-13

### Plugin SDK

- **0.7.1 — alternatives of a pasted key** (ADR plugin-contract-and-credential-spec,
  amendment 2026-11-11). `ApiKeyCredentialSpec.alternatives?: CredentialAlternative[]`
  (2 to 4 `{ id, label, help?, fields, steps }`): the connect page asks the person to
  choose one, shows its steps before the guide's own, and keeps only the shared fields
  and the chosen alternative's; `definePlugin` checks ids, labels, steps, that each
  field belongs to one alternative at most and that each alternative asks a secret.
  `guideText(guide, alternatives?)` reads the alternatives' steps too. An optional
  member: a patch.

### Added

- **Vercel: a token scoped to one project** (plugin 4.2.0; ADR
  one-place-to-authorize-services-token-first, amendment 2026-11-11, reversing the
  2026-10-31 refusal). The connect form offers "Team" (token + Team ID) or "One
  project" (token + Project ID). A project account is checked against
  `GET /v9/projects/{id}`, named after the project, discovers that project alone,
  sends the REST API no team and refuses every `teamId` argument and every other
  project. Team accounts are unchanged and need no reconnection; a team token
  refused the team now says it may be scoped to one project, and an unknown Team ID
  says so instead of blaming the scope.

## [2.0.0-alpha.18] - 2026-11-11

### Plugin SDK

- **0.7.0 — narrative, excludedTools, examples; a minor because the loader and
  `definePlugin` now refuse what 0.6 accepted** (a malformed `narrative`, an
  `excludedTools` name that is a declared tool), and before `1.0.0` such a rule
  is a minor. A pin built against 0.6 (`^0.6.0`) is turned away until it is
  rebuilt. A plugin declares what its public page shows (ADR
  plugin-contract-and-credential-spec, amendment 2026-11-05).
  `ProviderPlugin.excludedTools?: Record<toolName, reason>` names the tools of
  the provider the plugin deliberately leaves out, one sentence each
  (`definePlugin` refuses a name that is a declared tool);
  `ProviderPlugin.examples?: ToolSamples` holds the tool samples, which
  `assertCatalogCoverage(plugin)` now uses when no samples are passed.
  `SampleCall` and `ToolSamples` are exported from `@vaubaan/plugin-sdk` (still
  from `/testing`). A catalog macro-action may carry a `narrative` (two to four
  sentences, at most 600 characters, spec gateway-risk-model §4.6); the loader
  refuses one that is not a non-empty string within that length.

### Added

- **vaubaan.com plugin pages in the C3 layout** (website spec §2.3): the
  opening with the counts and the macro-actions in one sentence; the map, every
  permission by macro-action and undo row (impossible, costly, easy but
  sensitive, easy), tinted by its risk word, each row saying what the trust
  levels do, with a reading sentence computed from the counts; one spread per
  macro-action (narrative, the permissions against the three trust levels with
  the six facts, the fact that moves the gate tinted, the gate and quota a day,
  the rates as a note, an environment-scoped permission one line per
  environment, the macro-action's own column of the map beside it); the worked
  examples; Anything else and the tools left out; a mission worked out (Can /
  Asks first / Cannot); connecting an account in its three shapes (a pasted
  key, a client the gateway registers, a broker's client with its provider,
  scopes and the two ways to get one); retired permissions, tools, health and
  links. The page is HTML built from the data, with the gateway's display codes
  mirrored in the site's CSS, light and dark; the Markdown twin keeps the same
  order, the map as a list by undo row. The page never says "tier": the undo
  rows' words are `UNDO_ROW_WORDS` of `@vaubaan/policy-engine`.

### Changed

- **vaubaan.com reads everything a plugin page needs from the plugin and the
  policy engine** (website spec §2.3, ADR plugin-contract-and-credential-spec,
  amendment 2026-11-05). Per permission: the six facts, the undo word, the
  tier, the per-minute ceiling, the patterns, `replaced_by`, one variant per
  environment; per macro-action: its narrative and each entry written out at
  the three trust levels (gate or left out, quota, rate); per plugin: icon,
  colour, resource noun, the tools left out, the worked mission (first two
  macro-actions at Careful), and the declared examples run through `classify`
  at build — slices, permissions touched, the gate Careful gives each. The
  build fails, naming the plugin, the tool and the sample, when a sample lands
  only on the fallback or `classify` refuses it. Also: "Anything else" and the
  retired permissions, the counts of the opening, what each tool usually
  touches, the worked mission as Can / Asks first / Cannot. The credential says
  its client source (`pasted-key` with its guide and the tools each permission
  serves, `gateway-registered`, `broker` with provider and scopes); the connect
  page no longer describes a brokered way as a client the gateway registers.
  The words of the risk model (the six facts and their values, the gate words,
  Can / Asks first / Cannot, the trust levels), `tierFactsOf` and
  `macroActionsOf` move into `@vaubaan/policy-engine`: the gateway re-exports
  them, the site imports them, nothing is copied.
  `/plugins.json` carries all of it; the plugin page's Markdown prints the
  narratives.

## [2.0.0-alpha.17] - 2026-11-05

### Added

- **Asana plugin** (`@vaubaan/plugin-asana` 0.1.0): one resource per project, its sections, tasks,
  subtasks and comments, personal access token; macro-actions `read`, `work` and `clean-up`; a
  task is proven to belong to the mission's project before every task call.
- **Axonaut plugin** (`@vaubaan/plugin-axonaut` 0.1.0): the CRM, pipeline, quotations, invoices, payments, projects, tasks, tickets and products of one Axonaut account, with the API key of one Axonaut user; macro-actions `read`, `crm`, `sell` and `clean-up`; creating an invoice and deleting a record are irreversible and always ask first.
- **Outlook plugin** (`@vaubaan/plugin-outlook` 0.1.0): mail and calendar of a
  Microsoft 365 or Outlook.com account over Microsoft Graph, with a token from
  the OAuth broker's `microsoft` provider; one resource, the mailbox; reads
  zoned by sender, drafts and sends by recipient, invitations by attendee;
  macro-actions `read`, `draft`, `send`, `tidy`, `schedule` and `invite`.
- **The OAuth broker serves Microsoft** (`@vaubaan/oauth-broker` 0.5.0): the
  `microsoft` provider (identity platform v2.0, `common` tenant: work, school
  and personal accounts) with the delegated Graph permissions `User.Read`,
  `Mail.ReadWrite`, `Mail.Send` and `Calendars.ReadWrite`. Microsoft has no
  endpoint that revokes one refresh token, so `/revoke` for it answers 204
  without calling Microsoft (logged `reason: no_revoke_endpoint`). The account
  is read from the ID token's `email`, or its `preferred_username` when that is
  one address.
- **Plugins bundled with the image or pinned by the operator** (ADR
  plugins-bundled-or-pinned-by-the-operator): a plugin directory under
  `plugins.dir` (`/plugins` in the image) replaces the bundled plugin of the
  same id, logged at boot; `plugins.enabled` lists the plugins an instance
  registers. The boot stops (exit 78) on a pin built for another SDK range, a
  pin `definePlugin` refuses, two pins of one id, an unknown id in
  `plugins.enabled`, or a provider the store holds accounts for that no
  registered plugin serves. The release workflow publishes every bundled
  plugin as `ghcr.io/vaubaan/plugin-<id>:<version>` (a `plugin-<id>-v<version>`
  tag publishes one alone). The instance reads the published versions feed at
  start and daily (`updates.check`, on by default; `updates.feed_url`), a GET
  that carries nothing about it, and keeps what is behind and what an
  advisory names for Administration; nothing is downloaded.
  **Administration › Plugins** lists every plugin the instance knows (version,
  bundled or pinned and what a pin replaces, enabled or not, accounts served,
  community validation) under what the feed reports: the gateway or a plugin
  behind its release, an advisory naming a loaded version with the version that
  fixes it, a pin older than the bundled version; "Check now" re-reads the feed.
  The **Reference** names each plugin's version and tags a pinned one.
  `reseal` loads the plugins as the boot does, pins included.
- **Website: `/versions.json`**, the versions feed instances read, built at
  build time from `releases.json` and `advisories.json` (a malformed file fails
  the build), cacheable for an hour; the trust center and the telemetry docs
  name it among what leaves an instance.

- **The site answers `/.well-known/microsoft-identity-association.json`** from the request-time
  variable `MICROSOFT_IDENTITY_APP_IDS`: Microsoft's check that vaubaan.com is the publisher domain of
  the OAuth broker's Entra application. 404 when the variable is unset.

### Changed

- **The OAuth provider table is shared by the gateway and the broker**
  (`@vaubaan/oauth-broker` 0.4.0, ADR
  oauth-brokers-managed-in-settings-with-two-client-sources): endpoints,
  allowed scopes and consent parameters move to `packages/oauth-providers`;
  the broker runs a byte-identical copy in its own sources (still no
  dependency, no build step; a test fails when they differ), its content
  unchanged. The gateway reads the table and refuses to boot when a brokered
  plugin names a provider it does not list or a scope that provider does not
  allow; a structural test holds every shipped brokered plugin to it.

### Plugin SDK

- **0.6.0 — errors carry a brand, the SDK says its version.** Every error class
  the host inspects (`UpstreamAuthError`, `CredentialRefusal`,
  `UpstreamHttpError`, `UpstreamProtocolError`, `ExecutorRefusal`,
  `GitProtocolError`, `PktLineError`) sets a
  `Symbol.for('@vaubaan/plugin-sdk/<ClassName>')` brand, read by the new guards
  `isUpstreamAuthError`, `isCredentialRefusal`, `isUpstreamHttpError`,
  `isUpstreamProtocolError`, `isExecutorRefusal`, `isGitProtocolError`,
  `isPktLineError`; `SDK_VERSION` is the SDK's version. A minor, not a patch:
  the host recognises errors by brand only, so a pinned plugin built against
  0.5 (no brand) would have its errors misread; its range `^0.5.x` keeps it
  out.

### Documentation

- Facts a first visitor reads, made true again: Node.js 26 and npm 11 on the website's quick look and coding-agent install (and an `.nvmrc`); the upgrade page takes the new release image by tag or digest instead of waiting for a release; the deploy quick start clones into `gateway`; the deploy guides connect accounts on Accounts → Connect an account instead of the removed Company apps page; the site footer, trust center and README no longer say no version is published; the supported versions name the release candidates; customer names removed from test fixtures and script examples.

## [2.0.0-alpha.16] - 2026-11-04

### Added

- **Notifications reach messaging addresses and mail** (spec §4.2 bis), wave 2:
  in Settings → **Notifications** a person adds the incoming webhook of a
  Slack, Microsoft Teams (Workflows), Discord or ntfy channel, or any https URL
  that takes a JSON body, and switches mail to their own address on or off when
  the instance delivers mail. An address is kept only after a test message got
  a 2xx (the page says the status otherwise, never the URL), sealed under the
  master key, never shown back, at most 10 per person; each notification is
  posted to every address and recorded as delivered or failed, never retried.
  Slack, Teams and Discord must be on the vendor's hosts; ntfy and "Other"
  refuse `localhost`, private and reserved addresses, at add and before each
  send. A channel receives the notification's title, body and link only.
  Administration → People shows how many channels a person has. Migrations
  `0031_notification_addresses` (sealed, resealed by `reseal`) and
  `0032_notification_mail`. Audit acts `address-added`, `address-removed`,
  `mail-notifications-changed`. Outbound hosts in handbook configuration.
- **A resource set is one environment, with optional future resources** (ADR
  resource-set-is-one-environment-with-optional-future-resources): a set is an
  explicit list whose resources all carry one environment, plus `future`: a resource
  that later appears there (discovered, or relabelled into it) is written into the
  list, and one relabelled out of it leaves it, each audited on the mission
  (`mission-resource-joined`, `mission-resource-left`). What a mission reaches is its
  lists only, never the connection resolved at call time. Discovery runs every hour
  for the connections a future set depends on, and on demand from a mission card
  (`POST /api/missions/<id>/resources/check`); the mission detail says when each
  account was last checked. Drafts gain `future` and `env`; `{ scope: 'all' }`,
  `{ scope: 'connection' }` (now `all` + `future`) and a selection given on the
  connection are split into one set per environment. New issues
  `resource-set-mixed-env`, `resource-unlabelled` (an unlabelled resource enters a
  set only where no permission depends on the environment); notices
  `split-by-environment`, `unlabelled-resources-left-out` replace
  `later-resources-need-env-label`. Migration `0033_resource_set_future_and_env`
  writes whole-connection sets out as their lists with future on; a set spanning
  environments keeps working until its next edit splits it.

- **The OAuth broker caps refreshes per instance** (`@vaubaan/oauth-broker`
  0.3.0): each enrolled instance may call `/token` `refresh_per_hour` times an
  hour (600 unless set in `OAUTH_BROKER_CONFIG`, refilled evenly), so one
  instance cannot spend the quota of the client every instance shares. Past it
  the broker answers 429 `rate_limited` with `retry-after` before calling the
  provider; a gateway reads it as a broker failure and retries, never as an
  expired connection.

### Changed

- **Base image Node 26.13.0** (`node:26.13.0-bookworm-slim`, multi-architecture digest), for the
  gateway and the OAuth broker's Dockerfile.
- **The mission screen is cards** (spec §4.2): creating and editing show only the
  mission's cards — one account and the resources of one environment each.
  "+ Add an account" picks the account, then its resources grouped by
  environment, plus "+ future <resources>". Each macro-action is set Careful,
  Trusting, Autonomous or **Custom** (its permissions one by one in a modal,
  filterable by plane, "never in <env>" where the catalog refuses); the (i) of a
  row shows the same content read-only. A sticky bar says what changed. The
  mission page is that screen frozen, with today's use per macro-action (the
  permission closest to its limit, "Raise this limit") and "↻ Check now" on cards
  with future resources; stop, duplicate and replace key are in "···". The
  missions list hides stopped missions behind a Running / Stopped filter.
  Removed: the Simple/Advanced views, "Everything I hold" and "Select all" in the
  form, the rail, the mission page's permission table and its "ask me first"
  switch, "Change limits" and the stop zone.

- The management door's mission views carry `resource_selections` (`future` and
  `env` per set) instead of `resource_scopes`; the `resource-not-in-mission` hint
  field is `takes_future_resources`.

### Plugin SDK

- **0.5.1 — a plugin names its resources.** `ProviderPlugin.resourceNoun?:
{ one, other }` (new type `ResourceNoun`) says what one resource of the
  provider is called in the interface (`board` / `boards`); `definePlugin`
  checks both forms are lowercase nouns of at most 40 characters
  (`RESOURCE_NOUN_MAX_LENGTH`). Every shipped plugin declares one; the gateway
  says `resource` / `resources` for a plugin without one.

### Documentation

- **Running one's own OAuth broker**: `deploy/README.md` and the site's new
  page Operations → Your own OAuth broker walk a self-hoster through the
  broker Google Calendar needs (own Google client, `unattested`, enrolment,
  `oauth_brokers.<name>.*`). A provider page of a brokered plugin no longer
  says the gateway registers its own client there.

## [2.0.0-alpha.15] - 2026-11-02

### Added

- **Notifications on your devices** (spec §4.2 bis; ADR
  notifications-reach-the-persons-own-channels), wave 1: the interface is
  installable from the browser (`/manifest.webmanifest`, a service worker
  `/sw.js` that shows notifications and caches nothing), and Settings →
  **Notifications** subscribes this device, lists, renames and removes a
  person's devices. A device is told when a request opens in its person's
  inbox (claim, approval request, permission request), when an account of
  theirs needs reconnecting, when a mission of theirs is orphaned or revoked by
  someone else, and an administrator's when a scheduled backup fails or the
  master key names an administrator. A notification names the mission or
  account and the tool, never an argument, and leads to the page where the
  person answers. The home proposes it once when something waits ("Not now"
  remembered by the browser); Administration → People shows how many devices
  each person has. Web Push (RFC 8291 / RFC 8292) is built on `node:crypto` and
  `jose`, with a VAPID key pair the instance generates and seals: nothing to
  configure. Migration `0030_notification_devices` (subscriptions sealed under
  the master key, resealed by `reseal`). Outbound: the push services of the
  browser vendors, over 443 (handbook configuration). CSP gains
  `worker-src 'self'` and `manifest-src 'self'`. Audit acts `device-added`,
  `device-removed`.

- **GitHub: `github__add_labels` puts labels on an issue or a pull request**
  (1 to 20 names, each at most 50 characters, trimmed; a label the repository
  lacks is created) and answers the names the issue now carries. New risk
  `github.label-write`, one slice per label (`issue[N].label[<name>].W`) so a
  mission can be narrowed to named labels, in the macro-action `propose`
  (catalog version 12). Token permission: Issues (read and write), already
  asked. An agent can now put the `e2e` label that runs a pull request's
  browser tests.

- **Vercel: `vercel__disconnect_git` removes the Git repository link of a
  project** (`@vaubaan/plugin-vercel` 4.1.0, `DELETE /v9/projects/{id}/link`
  under the connection's team): pushes no longer trigger deployments. It is
  priced like the other build-pipeline writes, `vercel.project-settings-write`
  (macro-action `own`); no new risk. It answers `{ ok: true, projectId }`:
  Vercel's project object (environment values, deploy-hook URLs) is dropped.

### Security

- **Vercel: the `vercel__update_project_settings` answer no longer carries
  environment variable values nor deploy-hook URLs** (`@vaubaan/plugin-vercel`
  4.1.0). Vercel answers the PATCH with the whole project; it now goes through
  the project redaction of `get_project` (allow-list: the settings fields,
  `framework`, `buildCommand`, `rootDirectory`, `nodeVersion`…, come back as
  they are). The risk `vercel.project-settings-write` is `data: metadata`.

### Changed

- **Google Calendar calls Google's Calendar REST API v3** (plugin 0.4.0; ADR
  google-calendar-through-an-oauth-broker, rewritten 2026-11-02). Google's
  hosted Calendar MCP server is open to Google Workspace Developer Preview
  members only, and Google refused the application: plugin 0.3.0 could not
  work for us nor for any customer outside the Preview. The nine tools keep
  their names and are now the plugin's own, each on the REST API
  (`calendarList`, `events.list / get / insert / patch / delete`,
  `freeBusy.query`): no Developer Preview membership and no "AI-powered
  agent" client flag are needed any more. `sendUpdates` (`all`,
  `externalOnly`, `none`) replaces the MCP's `notificationLevel`; time ranges
  are `timeMin` / `timeMax`, text search `q`, paging `maxResults` /
  `pageToken`; `search_events` now honours `calendarId` (it searched the
  primary calendar only); `suggest_time` computes free slots from the
  free/busy of the account and the people named; `create_event` /
  `update_event` take `addGoogleMeet`. The deprecated `eventTypeFilter`,
  `attendeeEmails` (of `create_event`) and `addedAttendeeEmails` are gone.
  Same two scopes, same risks, same macro-actions (catalog version 4: the
  wording of `notify-guests` names `sendUpdates`).

### Upgrade notes

1. **Google Calendar connections keep working**: the sealed refresh token,
   the broker and the two scopes are unchanged, and an access token for them
   is valid on the REST API. The broker's Google Cloud project needs the
   Calendar API enabled (it already did); an account whose discovery failed
   under 0.3.0 for want of the Developer Preview only needs its calendars
   refreshed. Agents that sent `notificationLevel`, `startTime` / `endTime`
   to `list_events` or `query` to `search_events` are refused with the
   argument named, and use the new names.

## [2.0.0-alpha.14] - 2026-11-02

_Tagged on 2026-11-02 and never published: the release gate failed on browser tests whose GitHub
permission count was written by hand (#184 fixed the tests). Nothing was pushed to GHCR and no
GitHub release exists for this tag; its content is released as 2.0.0-alpha.15._

## [2.0.0-alpha.13] - 2026-11-02

### Upgrade notes

1. **The git remote's path names the provider.** It is now
   `<public_url>/git/<provider>/<owner>/<repo>.git` (`/git/github/acme/app.git`),
   and the kit's rewrite maps `https://github.com/` to `<public_url>/git/github/`.
   Agents configured from a kit taken before this version must take their
   mission's kit again (or replace `/git/` with `/git/github/` in their remotes
   and `insteadOf` rule): the old path answers `404` with the remotes the
   instance serves.

### Changed

- **A git remote per provider, any number of them** (ADR
  protocol-doors-belong-to-the-host). The git door resolves the plugin from
  the `<provider>` segment of its path and serves it only if it declares
  `gitRemote`; an unknown provider, or one without a git remote, is answered
  `404` before the key is read, and a mission without a connection on that
  provider is refused and audited by the resource stage. The registry no
  longer refuses a second plugin declaring `gitRemote`. The catalog's
  `git_remote`, the kit (one `insteadOf` rule per provider), the mission page
  and the Reference give the new URLs.
- **Telemetry: a stable, framed instance identifier replaces the daily one.**
  The instance profile (level `usage-stats` only) carries `instance_id`, 128
  random bits the gateway draws once and keeps in its store, instead of a
  `day_id` drawn again every UTC day. It is never sent with a call report or a
  decision. Settings → Administration → Telemetry shows it and has a
  **Regenerate identifier** button (audited as `config-changed` on
  `instance-config:telemetry-instance-id`). A restore from a backup keeps it.
  The collector still accepts `day_id` from earlier gateways.
- **Telemetry: the community success rate leaves out rejected credentials.**
  `plugin_stats` gains `credential_rejections`; `success_rate` is
  `successes / (reports - credential_rejections)`, null when nothing is left,
  and `validated` uses it. The badge shows no rate for a null one.
- **Collector**: new public view and endpoint `GET /v1/plugin_instances`
  (distinct gateways per plugin, version and minor over 90 days); `day_id`
  renamed `instance_id` in `deploy/collector/schema.sql` (apply it before
  deploying the site). Rows stored before 2026-11-02 over-count gateways until
  the window rolls past them.
- **vaubaan.com plugin pages show the figures of every version.** The plugin
  pages, their Markdown twins, `plugins.json` and `llms-full.txt` read the
  collector when a page is served, refreshed at most hourly. `/plugins` lists
  `Plugin | Version | Gateways | Calls | Success` with two rows per plugin (the
  minor of this release, then the latest other minor known; the Permissions
  column is gone); each plugin page says how many gateways run it and lists its
  last ten versions with `Validated`; `/plugins/health` explains the figures.
  Nothing is hidden below the report threshold any more: `validated` is a mark,
  not a gate. `plugins.json` gains `health_refreshed_every_seconds`,
  `health_read` and `health_footnote`; per plugin, `health` is `gateways`,
  `minors[]` and `versions[]`.

### Plugin SDK

- **0.5.0 — any number of plugins declare `gitRemote`.** `PluginRegistry`
  loses `gitRemote()` (the single plugin declaring one) and gains
  `gitRemoteOf(id)` (the plugin `id` names, if it declares a git remote) and
  `gitRemotes()` (all of them); the registry no longer refuses two plugins
  declaring `gitRemote`. `GitRemoteCapability` is unchanged:
  `repositoryOf(path)` still receives the path after the provider segment,
  `.git` removed.

## [2.0.0-alpha.12] - 2026-11-01

### Upgrade notes (from 2.0.0-alpha.11)

Read these before starting the new image on a running instance:

1. **Sign-in provider `idp`.** Its callback is now
   `<public_url>/auth/callback/idp`: add it at the identity provider (beside
   `/auth/callback`, which nothing serves any more) **before** upgrading, or
   nobody signs in through it. Settings saved in Administration under the old
   single-provider keys are moved to the provider `idp` at the first start; the
   variables `VAUBAAN_IDP_*` / the `idp:` block stop the boot (exit 78) and are
   written `VAUBAAN_SIGN_IN_IDP_KIND=oidc`, `VAUBAAN_SIGN_IN_IDP_ISSUER`,
   `…_CLIENT_ID`, `…_CLIENT_SECRET`, `…_CLAIM_*`, `…_ALLOWED_EMAIL_DOMAINS`,
   `…_INVITATION_ONLY` (`sign_in.idp.*`). An admin group whose name holds a
   colon is written `idp:<group>`.
2. **A source of client addresses.** The image refuses to start without
   `VAUBAAN_TRUSTED_PROXIES` or `VAUBAAN_CLIENT_IP_HEADER`, unless
   `VAUBAAN_ACCEPT_SHARED_ADDRESS_WINDOWS=1`. The reference compose file now
   trusts Caddy's fixed address `172.30.253.2` on a network of its own
   (`172.30.253.0/29`): if your `.env` sets `VAUBAAN_TRUSTED_PROXIES=172.16.0.0/12`,
   remove it. Railway: set `VAUBAAN_CLIENT_IP_HEADER=x-real-ip` once verified
   (`deploy/railway.md`), `VAUBAAN_ACCEPT_SHARED_ADDRESS_WINDOWS=1` until then.
3. **The master key leaves the data volume (Compose).** `compose.yaml` mounts
   a new `gateway-key` volume at `/keys` and the example `.env` names
   `/keys/master.key`. An instance whose `.env` still names `/data/master.key`
   keeps starting, with a boot warning: copy the key there, name it in `.env`,
   then remove the old copy (`deploy/README.md`, "Upgrading an instance whose
   key is on the data volume").
4. **Mission tokens issued before 2.0.0-alpha.1 and never used since** are
   revoked by migration 0028 (they were still stored as argon2id) and must be
   re-issued: rotate the member's key, or replace the named key. Tokens used
   once since then are not affected.
5. **Accounts created before 2.0.0-alpha.1 that nobody signed in to since**
   (stored without an issuer) are no longer bound at their next sign-in: the
   person gets a new account; the boot log counts such accounts.

### Security

- **A deadline on every plugin call** (`execution.call_timeout_seconds`,
  `VAUBAAN_EXECUTION_CALL_TIMEOUT_SECONDS`, default 120). The plugin receives a
  signal that fires when the caller leaves or the deadline passes, and the
  gateway stops waiting at the deadline even for a plugin that ignores it: a
  provider that never answers no longer pins the request, the decrypted
  credential and the audit entry. Such a call is audited `upstream_error … (timeout)`,
  stays counted, and the agent reads `Upstream error: timeout: …`. Discovery,
  refresh and the git sweeper carry their own bounds; no plugin call runs
  without a signal.
- **The master key apart from the store by default.** The reference compose
  file keeps the generated key on a volume of its own; the boot warns when the
  key file and the store share a mount, unless
  `encryption.accept_key_beside_store` (`VAUBAAN_ACCEPT_KEY_BESIDE_STORE=1`).
- **No shared address windows in production by accident.** With
  `NODE_ENV=production` the boot refuses a configuration with neither
  `trusted_proxies` nor `client_ip_header` unless
  `accept_shared_address_windows`; the request page keys its window on the
  signed-in user, so an anonymous flood never holds a creator out of an
  approval link; the compose file no longer trusts the whole Docker pool.
- **Wrong bootstrap tokens in setup mode survive a restart**: counted in
  `setup-misses` beside the key file, removed once the setup completes.
- **A token, a share and held arguments are reached with their parent only**:
  the repositories take `(missionId, tokenId)`, `(connectionId, shareId)` and
  `(missionId, requestId)`; a bare-id lookup does not compile.
- **The argon2id token path is gone** (the `argon2` native addon stays, for
  local-account passwords):
  migration 0028 revokes the tokens still stored that way.

### Added

- **Resource sets: one account of a mission split in parts with their own
  rights and budget** (risk model §4.7). In the mission form, an account with
  two resources or more offers "+ Add a resource set": each set picks its
  resources (or takes every resource no other set picks, or the whole account)
  and has its own trust levels and lines. A call naming a resource is judged,
  gated and counted by that resource's set; a call naming none, or resources of
  several sets, must be allowed in each of them, waits for the strictest gate
  and is charged in each. What a call creates joins the set it was judged
  against (judged against several: the whole-account set if any, else the
  first of them). The management door, the preview, an edit, a share's duplicate, the
  bootstrap kit and the mission page accept or show `resource_sets`; a draft
  without them is one set, as before. Migration 0029 gives every existing
  mission one set per account: nothing changes for it.
- **Trust-raise proposals** (risk model §4.7). After 10 approvals granted on
  one macro-action of one resource set, with no refusal since its trust level
  last changed, the mission page and Now offer the creator to raise it by one
  level. "Raise" opens Edit mission at the new level, naming the lines edited
  by hand it replaces; "Not now" hides the offer until as many approvals again.
  Nothing is raised automatically, and Autonomous is never offered. The
  threshold is `trust_raise.after_approvals`
  (`VAUBAAN_TRUST_RAISE_AFTER_APPROVALS`, default 10).
- **Contributors sign off their commits** (Developer Certificate of Origin,
  no CLA): `git commit -s`, explained in `CONTRIBUTING.md`; the CI job
  `audit` refuses a pull request with an unsigned commit
  (`scripts/dco-check.mjs`).
- **Governance and plans are written down**: `MAINTAINERS.md` (who
  maintains, how decisions are taken, how a maintainer is added, how the code
  is written with coding agents), `ROADMAP.md`, `.github/CODEOWNERS`, a
  first-contribution section and the label list in `CONTRIBUTING.md`, a
  `NOTICE` file, and `docs/architecture.md`, the path of a request in ten
  minutes.
- **Ceilings and counters** (spec §4.3 bis). `limits.users`,
  `limits.connections` and `limits.active_missions` (`VAUBAAN_LIMITS_*`, each a
  whole number >= 1, absent unlimited) cap what the instance holds: only an
  addition is refused at the ceiling — a first sign-in, an invitation, a
  reactivation; a new connected account (never a reconnection); an issuance,
  a duplicate, a v4 import, or a new end for an ended mission — with the count
  and the ceiling in the refusal (`instance-limit-reached` on the management
  door). Nothing existing is cut. Settings → "This gateway" shows each count
  against its ceiling. `GET /ops/stats`, opened by the bearer `ops.token`
  (`VAUBAAN_OPS_TOKEN`, at least 32 characters; absent: 404), answers counts
  only: users, connections by provider, active missions, the day's calls, the
  store's size, the sealed values per key version, the ceilings.
- **New mission and Edit mission compose a policy from macro-actions at a
  trust level** (ADR macro-actions-and-trust-levels-prefill-the-policy, risk
  model §4.6). Per account, the Simple view lists the service's
  macro-actions, "Anything else" included; each ticked at Careful, Trusting
  or Autonomous says what it writes here (runs freely, asks first, left out,
  not available to you) and the account says its highest tier. The
  Advanced view is the permission-by-permission editor; "Everything I hold
  on this account" stays. The mission still stores the explicit list; the
  trust levels are kept (migration 0025, `mission_connections.crans_json`) only to
  redraw the form, which opens in the Advanced view when the lines differ
  from what the trust levels write. A draft may carry `trust_levels` per connection;
  unknown macro-actions are dropped. The preset chips are gone from the form.
- **Agents compose missions from macro-actions too; presets are retired.**
  On the management door a draft connection gives `trust_levels` (macro-action →
  trust level) and the preview writes its policy, reporting what the trust levels leave
  out in `left_out` (outside the authority, no resource in the environment,
  or a tier the trust level does not accept). `list_my_connections` says what
  each macro-action yields at each trust level (`at_trust_level`) and `get_catalog` gives
  each risk's tier and macro-action, the macro-actions with their base
  budgets and the trust level table. "Give access" ticks a macro-action's
  permissions in one click; the Reference compares every permission across
  the three trust levels. A risk whose tool hands the agent a token that can write
  asks first at every trust level. The v4 import writes each kept risk at
  Trusting; "Everything I hold" takes its budgets from the macro-actions at
  Autonomous.
- **Gmail sends mail over SMTP** (`@vaubaan/plugin-gmail` 1.1.0, ADR
  gmail-over-imap-with-an-app-password amended). Two tools: `send_message`
  (a plain-text message) and `send_draft` (an existing draft as it is, by
  its id, refused unsent unless its To, Cc and Bcc are the ones the call
  declares; it leaves Drafts once sent). They go to `smtp.gmail.com:465`
  with the app password the connection already holds, through `nodemailer`;
  Bcc travels in the envelope only, and Gmail files the copy in Sent. Four
  new risks price a send by its worst recipient: to the mailbox itself, to
  internal recipients, to allowlisted contacts, to anyone else (irreversible,
  personal data, public). They form the new "Send" macro-action:
  an existing mission gains no send until its creator accepts one. A refused send opens no connection. Gmail catalog version 8.

- **The OAuth broker runs without an enclave** (`@vaubaan/oauth-broker` 0.2.0,
  ADR oauth-broker-can-run-without-an-enclave). The published image with
  `OAUTH_BROKER_PLATFORM=unattested` opens one plain HTTP listener for the
  API, the callback and `/healthz`, behind the platform's TLS. Its secrets
  come from `OAUTH_BROKER_SECRET_GOOGLE_CLIENT_SECRET` and
  `OAUTH_BROKER_SECRET_REFRESH_TOKEN_SEALING_KEY`, each removed from
  `process.env` once read. `/attest` answers 404 `not_attested`. Tokens are
  still sealed to their instance and the configuration still holds digests
  only. Gateways reach such a broker only when declared `attestation: none`,
  at a URL such as `https://broker.example.com` (port 443 implied), and say
  "not attested". Whoever operates the platform can read both secrets and run other code in
  the image's place. In
  Confidential Space nothing changes: the launch policy still fixes the
  platform.

### Changed

- **The provider `idp` is an ordinary sign-in provider.** The single-provider
  keys (`idp.*`, `VAUBAAN_IDP_*`), the settings form that saved them and the
  `/auth/callback` route are gone; stored settings move to `sign_in.idp` at boot
  (upgrade note 1). Administration audit entries of its settings say
  `sign-in:idp`.
- **The connect page keeps the plugin's sentence of a rejection** ("Gmail
  refused the IMAP sign-in of x: the app password is wrong…"), masked of every
  value of the pasted credential, instead of "the provider rejected the
  credential (HTTP 401)"; refreshes, later discoveries and logs keep the status
  alone.
- **The account page names the permissions a token lacks**, when the service
  says what the token holds (`CredentialCheck.granted`).
- **Configuration**: `execution.call_timeout_seconds`,
  `encryption.accept_key_beside_store`, `accept_shared_address_windows` are new;
  the `idp.*` keys are refused.
- **Code a visitor reads first**: the test fakes moved from `src/server` to
  `apps/gateway/tests/support`; the pure rules a form runs from `src/server` to
  `src/lib`; one form reader (`http/form.ts`) and one client `postJson` /
  `useAction`; the barrels of `@vaubaan/shared`, `@vaubaan/gateway-core` and
  `@vaubaan/policy-engine` name their exports; property tests cover the slice
  matcher, the argument fingerprint, the audit reason and the trust-level
  budget.

- **The trust levels speak English** (owner decision of 2026-10-31, ADR
  macro-actions-and-trust-levels-prefill-the-policy, renamed from
  `macro-actions-and-trust-crans-prefill-the-policy`). The trust level a
  creator picks for a macro-action is Careful, Trusting or Autonomous, and
  the tier of a risk (1 mild to 4 irreversible) decides what each writes;
  what each level writes is unchanged. Breaking for agents using the
  management door: `crans` is now `trust_levels`, values
  `careful|trusting|autonomous` (were `prudent|confiant|autonome`);
  `list_my_connections` says `at_trust_level` (was `at_cran`), `get_catalog`
  gives each risk's `tier` (was `palier`) and the `trust_levels` table, and a
  line a trust level leaves out has `reason: 'trust-level'`; a draft asks
  for everything the user holds with `everything_i_hold: true` (was
  `preset: 'everything-i-hold'`, and `unknown-preset` is gone). The
  decision core's entry point is `evaluateCallForMission` (was
  `evaluateCallForToken`), without the v4 explicit deny. Migration 0027
  renames `mission_connections.crans_json` to `trust_levels_json` and
  rewrites the stored values to the new names, so a running instance keeps
  every mission's recorded levels on upgrade; agents holding a draft with
  `crans` must send `trust_levels`.

- **Google Calendar asks two scopes instead of four**
  (`@vaubaan/plugin-google-calendar` 0.3.0): `calendar.calendarlist.readonly`
  and `calendar.events`, which Google's reference accepts for every read tool
  and `suggest_time`; `calendar.events.readonly` and
  `calendar.events.freebusy` are no longer asked, and the broker's allowlist
  (`@vaubaan/oauth-broker` 0.2.2) no longer admits them: a gateway on an older
  plugin must upgrade, and a connection made before is reconnected.
- **The README opens for a visitor**: a short pitch, badges, two screenshots
  of the demo, `npm run demo` first, "How it works" in a few lines, and a
  Status that says what to expect from a pre-release. The handbook
  `cutover-from-v4` is now `first-install`. `npm run test` passes in a source
  tarball, without `.git`.
- **The documents say what the repository does.** `SECURITY.md` names the
  supported line (the latest `2.0.0-alpha` pre-release, cut from `main`) and
  when each scanner runs; `README.md` and `CONTRIBUTING.md` target `main` and
  Node 26; the deploy README, the example configuration and the collector
  README say that the built-in collector URL is the project's live collector,
  which an enabled instance sends to, and what each telemetry level carries;
  the Supabase and Railway plugin READMEs describe the pasted token their
  code declares instead of a retired OAuth app; the website's status copy
  names the published pre-releases; the pull-request and issue templates ask
  for macro-actions, not presets, and offer the three credential kinds that
  exist. Test fixtures name an imaginary company.
- **Plugin SDK 0.2.0: the token guide is structured, and says how wide to
  grant** (ADR one-place-to-authorize-services-token-first, amended
  2026-10-31). Breaking for plugin authors: `TokenGuide.steps` are
  `GuideStep { do, url?, code? }` instead of strings; a guide declares
  `reach { what, grant, why }` and `expiry` (`provider-reports`,
  `person-types` with `recommendedDays`, or `none` with a `reason`) in place
  of `recommendedExpiryDays`; `docsUrl` is required. `CredentialCheck` may
  carry `granted`, the permissions the provider confirmed. An `api-key`
  way without `label`, `createUrl`, `guide` or `verify` is refused by
  `definePlugin`: the guide is part of the plugin contract, the template
  (`@vaubaan/plugin-template` 0.1.4) ships a complete one and
  `plugins/README.md` step 5 says what each part holds. The test kit gains
  `guideText` and `apiKeyCredentialFixture`. The GitHub, Supabase, Notion, CalDAV, Fly, Context7,
  Railway and Gmail guides move to the new shape (`@vaubaan/plugin-github`
  4.0.5, `-supabase` 5.0.5, `-notion` 0.1.5, `-caldav` 0.1.3, `-fly` 0.3.4,
  `-context7` 0.1.5, `-railway` 5.1.4, `-gmail` 1.1.1).
- **The connect page shows the whole guide, open.** How wide to grant and
  why sits above the steps; a step links its page and shows its command as
  code to copy; the service's documentation is linked; the expiry is worded
  by who knows it (the service reports it and the account page warns, the
  person picks it and the gateway cannot read it back, or the token does not
  expire and how to end it); "Tick all of them" for the permissions. The
  how-to of a sign-in or a key pair is open by default.
- **The guided services ask for fewer visits.** Notion asks to share the
  pages before the paste, so the first discovery finds them; CalDAV has one
  step per server (iCloud, Fastmail, Nextcloud) with its page and the server
  URL to copy; Fly links its dashboard's Tokens page and offers the
  `fly tokens create org` command to copy, with no caveat file to write;
  Gmail checks IMAP before the paste; every step is an action, the notes
  moved into how wide to grant. Supabase and Fly say the expiry is chosen
  at the service and not read back. A structural test holds every shipped
  token way to the complete guide.
- **Cloudflare DNS, Stripe, Vercel, Upstash Redis and Resend guide the
  connection and check the token at paste** (`@vaubaan/plugin-cloudflare-dns`
  3.0.5, `-stripe` 0.4.5, `-vercel` 3.0.5, `-upstash-redis` 3.2.4, `-resend`
  0.5.4). Each connect page now has the exact token page, numbered steps,
  how wide to grant and why, the permissions mapped to the tools they unlock
  (Cloudflare's four permission rows, Upstash Read/Write, Resend Full access)
  and the expiry; "Check and connect" asks the service first: Cloudflare
  reads the token's status and expiry and names the accounts of its zones,
  Stripe names the account each secret key opens, Vercel checks the token
  opens the team and reads its expiry, Upstash checks the key, Resend names
  the account by its domains. A Cloudflare token without zones, a Stripe
  restricted key that cannot read its account, a Vercel token that cannot
  open the team and a Resend Sending access key are refused with what to
  change. Stripe asks for the secret key instead of a restricted one.
- **Every risk catalog groups its risks into macro-actions** (ADR
  macro-actions-and-trust-levels-prefill-the-policy), 3 to 5 per connector in
  its own words (Gmail: Search the mail, Draft, Tidy; GitHub: Read, Propose,
  Ship, Administer…), each risk listed once with a base budget. A catalog
  without them, or with a live risk in none or in two, no longer loads. The
  policy engine gains the trust levels (Careful, Trusting, Autonomous) that turn
  a macro-action into explicit lines: the gate follows the risk's tier, read
  from its vector, and the budget is multiplied ×1, ×3 or ×10. Every shipped
  plugin gains a patch version and a `catalog_version`.
- **The OAuth broker logs why a redeem was refused** (`@vaubaan/oauth-broker`
  0.2.1). The gateway still gets one `invalid_grant`; the access log line of
  `/grants/redeem` now carries a fixed `reason`: `grant_unknown`,
  `consent_incomplete`, `flow_mismatch`, `provider_not_served`,
  `provider_refused`, `provider_unavailable` or `no_refresh_token`. Never
  provider text.
- **Plugins call their provider through the SDK's transport.** The template
  (`@vaubaan/plugin-template` 0.2.0) uses `httpJson`, `refusalResult` and
  `jsonResult`; a workspace list it cannot read is a provider failure
  (`UpstreamProtocolError`), no longer a plain error. Miro
  (`@vaubaan/plugin-miro` 0.5.0) drops its own JSON-RPC client for the SDK's:
  a JSON-RPC error frame, or a refused board search, is now recorded as the
  provider's failure (HTTP 502) instead of a fault of the plugin. GitHub
  (`@vaubaan/plugin-github` 4.0.6) imports the git wire code from
  `@vaubaan/plugin-sdk/git`. A plugin, its tests included, may import nothing
  of the gateway but the SDK (lint rule).
- **Every provider plugin calls its provider through the SDK, declares its
  names once and takes its identifiers from the SDK** (audit of the plugin
  SDK, findings M2, M4, M5, M6, M9). No plugin reads a response with
  `.json()` / `.text()` or casts an answer to a `…Dto` type: answers go
  through `httpJson`, `readBounded` and type guards, the rewrapped MCP
  servers through the SDK's client, and an answer the plugin cannot read —
  not JSON, a JSON-RPC error frame, a shape the guard refuses — is the
  provider's failure (`UpstreamProtocolError`, HTTP 502), no longer a plain
  error filed as a fault of the plugin. Executors decline only with
  `refusalResult` / `ExecutorRefusal`. Every plugin has a `src/identity.ts`
  (provider id, tool names) and no other file writes them; `ANY_IDENT`
  comes from the SDK. GitHub writes an identifier the slice grammar cannot
  carry as "any" instead of repairing it, declares its global search as an entity, and
  its job slices and Vercel's deployment and environment-variable slices go
  through their declared parents; no catalog changes. New versions:
  `@vaubaan/plugin-github` 5.0.0, `-supabase` 6.0.0, `-railway` 6.0.0,
  `-vercel` 4.0.0, `-cloudflare-dns` 4.0.0, `-upstash-redis` 4.0.0, `-gmail`
  2.0.0 (a refusal no longer carries `structuredContent`), `-ssh` 2.0.5
  (`command-classes.ts` split into `src/command/`), `-stripe` 0.5.0 (an
  undeclared argument is declined by the executor too), `-resend` 0.6.0,
  `-fly` 0.4.0, `-notion` 0.2.0, `-context7` 0.2.0, `-google-calendar`
  0.2.0. Structural tests hold the rules: `plugin-transport`,
  `plugin-names-declared-once`, `plugin-identifier-helpers`,
  `plugin-versions` (a plugin README states no version any more) and
  `plugin-data-model-paths` (no known gap left).

- **The image carries `LICENSE` and `NOTICE`** at `/app`, as a redistribution
  under Apache-2.0 should.

### Removed

- **Catalog presets.** No plugin ships `presets`, a catalog with the key no
  longer loads, and the plugin SDK loses `presetsOf`, `assertPresetsValid`
  and the `Preset` types (`policyFromMacroActions` in `@vaubaan/plugin-sdk/testing`
  writes a test policy from macro-actions instead). A draft's `preset` takes
  only `everything-i-hold`; any other id is `unknown-preset`. The management
  door's `presets` fields are replaced by `macro_actions`, `trust_levels` and
  `everything_i_hold`, and the preview's `skipped_from_preset` by `left_out`.
  Every plugin gains a patch version and a `catalog_version`; Gmail's comes
  with its 1.1.0.

### Security

Fixes from the pre-publication security audit of 2026-10-31.

- **The second factor is locked after ten wrong codes**, for fifteen
  minutes, counted per person in the store (migration 0026); a sign-in then
  answers `second-factor-locked`. The step that asks for the code lasts ten
  minutes from the password, wrong codes included: retrying no longer
  extends it.
- **Password hashing no longer blocks the gateway.** Local-account
  passwords are hashed by the native `argon2` binding on the thread pool
  instead of libsodium's synchronous build, with the same limits and format:
  stored passwords verify unchanged, and an earlier image still verifies a
  password set by this one. The instance-wide window of the password forms
  goes from 300 to 60 posts a minute, and a locked account is refused
  before any hash.
- **"Forgot password" answers before the reset link is made and mailed**,
  so its time no longer tells whether an address has an account.
- **Testing a sign-in provider is a form**, origin-checked like every
  mutation (`POST /auth/test/<id>`); a link can no longer start a test.
- **Provider plugins refuse redirects** (`redirect: 'error'` on every call),
  so a custom credential header (Supabase's `apikey`) cannot follow one to
  another origin; a Semgrep rule holds it for new plugins. Patch releases:
  `@vaubaan/plugin-cloudflare-dns` 3.0.5, `-context7` 0.1.5, `-fly` 0.3.4,
  `-github` 4.0.5, `-notion` 0.1.5, `-railway` 5.1.4, `-resend` 0.5.4,
  `-stripe` 0.4.5, `-supabase` 5.0.5, `-upstash-redis` 3.2.4, `-vercel`
  3.0.5.
- **CalDAV sends the app password to the typed server and to the calendar
  home's host announced at discovery only** (`@vaubaan/plugin-caldav`
  0.2.0), not to any sibling host a later
  answer names.
- **The reference deployment is hardened**: the Compose gateway runs on a
  read-only root filesystem with no capability and no new privilege (`/tmp`
  a tmpfs), Caddy compresses static assets only (no compression oracle on
  pages that show a token), the image installs and builds as an
  unprivileged user, and the entrypoint never follows a link on `/data`.
- **A release is never published un-audited**: the dependency audit fails a
  release run when the registry cannot answer (a merge still only warns).
- Mission-token symbols are drawn without modulo bias; the attested OAuth
  broker's key pinning is held by a structural test and a Semgrep rule;
  every CI checkout keeps no token.

### Plugin SDK

`@vaubaan/plugin-sdk` is versioned on its own, by the rule of the
[plugin SDK handbook](docs/handbook/plugin-sdk.md) (Versions): below `1.0.0` a
minor version may break a plugin, and every breaking change is listed here.
The package is now publishable (`dist/` with declarations, three entry points)
but not published.

- **0.4.0 — no tool hands a token, and the test kit speaks English.**
  `tokenHandouts`, `TokenHandout` and `writeHandoutRiskIds` are gone (owner
  decision of 2026-10-31, spec §2.4): a plugin that still declares
  `tokenHandouts` does not load (`RETIRED_TOKEN_HANDOUTS_ISSUE`). No shipped
  plugin declared one. The policy engine's `TrustLevelCandidate` loses
  `hands_write_token`, the Reference loses its "hands a token" marks and the
  mission page its raw-token warning. `@vaubaan/plugin-sdk/testing` renames
  `MacroActionCranChoice` to `MacroActionTrustLevelChoice` and `palierOf` to
  `tierOf`; trust levels are `careful|trusting|autonomous`.

- **0.3.1** — `httpJson` takes `rawBody` (a form, a multipart `FormData`,
  bytes) instead of a JSON `body`, never both: Stripe, Cloudflare's zone
  import and Supabase Storage send it.
- **0.3.0** — the contract slimmed, one way to call a provider (ADR
  plugin-contract-and-credential-spec, amendment of 2026-10-31). Breaking:
  - `ProviderPlugin.normalizeForCaps` and `ProviderPlugin.normalizeArgs` are
    removed, with `flags.ts` (`PluginHostFlags`, `DEFAULT_HOST_FLAGS`,
    `normalizeArgsIfEnabled`): no host called them.
  - The git wire code and `GitRemoteCapability` with its types leave the main
    entry for `@vaubaan/plugin-sdk/git`.
  - No longer exported from the main entry: `ScopeCaps`,
    `CREDENTIAL_SENTENCE_MAX_LENGTH`, `structuralIssues`, `isCompleteVector`.
  - Added: `httpJson`, `upstreamFailure`, `readBounded`, `readBoundedText`,
    `readPrefixText`, `readShape`, `anyJson`, `UpstreamProtocolError` (502),
    `UpstreamAnswerTooLarge`, the upstream MCP client (`mcpRequest`,
    `callUpstreamTool`, `firstJsonRpcFrame`, `upstreamToolResult`),
    `textResult`, `jsonResult`, `isRecord`, `isList`, `slicePathIssue`,
    `catalogPathIssues`; in `/testing`, `assertSlicesOnDataModel`,
    `decideCall` and the policy-engine functions plugin tests use
    (`risksTouchedBy`, `evaluateCall`, `envResolverFor`, `indexCatalog`,
    `qualifyRiskId`, `tierOf`, `matches`…).
- **0.2.0** — the token guide is structured (entry under Changed). Breaking:
  `TokenGuide.steps` are `GuideStep { do, url?, code? }`;
  `recommendedExpiryDays` is replaced by `expiry`; `reach` and `docsUrl` are
  required; an `api-key` way without `label`, `createUrl`, `guide` or `verify`
  is refused by `definePlugin`. Since 0.1.0 also: catalog presets are retired
  (`presetsOf`, `assertPresetsValid`, the `Preset` types removed; a catalog
  with `presets` does not load).

## [2.0.0-alpha.11] - 2026-10-29

### Added

- **The OAuth broker** (`apps/oauth-broker`, `@vaubaan/oauth-broker` 0.1.0):
  the open-source broker of ADR oauth-broker-stateless-in-an-attested-enclave.
  It keeps no token: the instance receives the refresh token at the redeem,
  **sealed to that instance** (AES-256-GCM, opened only for the instance's own
  broker key), and the broker opens it and adds the client secret only when
  that instance refreshes or revokes. Flows live ten minutes in memory, at most
  500 per instance; the instance and the PKCE verifier are checked before the
  provider's code is exchanged, and every flow starts with a PKCE verifier of
  the broker's own. Its gateway API speaks TLS with a key generated in the
  enclave; `POST /attest` — no key, no body, rate-limited — answers a cached
  attestation bound to that key. The configuration holds digests only (it is
  readable from the attestation). Google Confidential Space adapter
  (attestation token from the launcher; client secret and sealing key through
  Workload Identity Federation and Secret Manager) and a development adapter.
  No dependency outside Node; provider endpoints compiled in. The image is
  reproducible and signed keylessly with cosign by a workflow that runs on
  `oauth-broker-v*` tags only, and pushes nothing before two builds from
  scratch agree. Spec `docs/spec/oauth-broker.md` (draft), handbook
  `docs/handbook/oauth-broker.md`.
- `oauth_brokers.<name>.attestation` (`VAUBAAN_OAUTH_BROKER_<NAME>_ATTESTATION`):
  `required` (the default) or `none`, for your own broker outside an enclave;
  the connect page and the account page then say the broker is not attested.
  It never widens the allowlist. An attested broker is reached over https
  only.

### Changed

- **The OAuth broker keeps no token, and the gateway verifies it before it
  sends anything** (ADR oauth-broker-stateless-in-an-attested-enclave). The
  contract of 2.0.0-alpha.10 changes: the redeem answers the provider's
  refresh token, which the instance seals with the connection; the refresh is
  `POST /token {provider, refresh_token}` and the revocation
  `POST /revoke {provider, refresh_token}`; an `invalid_grant` on a refresh
  makes the connection expired; errors are `{error, message}`. Every call
  goes over a TLS connection whose key an attestation of the broker carries
  (`POST /attest`, with no body and without the broker key, which goes only
  over a pinned, verified connection): a Google Confidential Space token the
  broker caches and refreshes every five minutes, checked against Google's
  keys, at most ten minutes old, debug off, a stable image on a confidential
  VM (AMD SEV, SEV-ES or Intel TDX), bound to the connection's TLS key, and an
  image digest on the allowlist shipped with the release
  (`broker-measurements.json`). The broker's URL is a root URL with a port;
  the broker runs as a single replica (one pinned key). The refresh token is
  opaque to the gateway. This release admits OAuth broker
  0.1.0 on Google Confidential Space (image digest
  `sha256:40d4ebfc018ce1dd283e4e820de084747f66a2d734129ca0e43305bb95a7d980`);
  a broker reporting any other measurement gets nothing, and connecting says
  "no attested broker version admitted by this release". No broker was
  ever enrolled, so no connection or configuration needs migrating.
- **Service marks are drawn in their brand colour.** The icon of a service
  (Accounts, the connect picker, the mission form, Reference) is drawn in the
  colour its plugin declares (`ProviderPlugin.iconColor`, Simple Icons' hex
  for the brand) on the same neutral square; a near-black brand (GitHub,
  Notion, Vercel, Railway, Resend, Miro, Fly.io) takes the ink in the dark
  theme. Every shipped plugin declares its colour; the released ones gain a
  patch version.
  ADR service-marks-in-brand-colour, amending
  service-icons-declared-by-the-plugin.

- **The image carries `LICENSE` and `NOTICE`** at `/app`, as a redistribution
  under Apache-2.0 should.

### Removed

- The mission page's **Modify permissions** button and its page. Adding or
  removing a permission by hand is **Edit mission**, which has done the same,
  with the rest of the mission, since alpha.8; the narrower editor remains the
  screen that answers an agent's permission request.

## [2.0.0-alpha.10] - 2026-10-27

### Added

- **CalDAV Calendar plugin** (`@vaubaan/plugin-caldav` 0.1.0): calendars on
  any CalDAV server — iCloud, Fastmail, Nextcloud and the others that speak
  the standard — connected with a server URL, a username and an app password.
  Each calendar is a resource; six tools list calendars and events, read an
  event, and create, change and delete one, as JSON fields (the plugin writes
  the iCalendar itself). Writes are priced by who the server may notify:
  attendees inside the company domains, on the allowlist, or outside; a
  change or a deletion is checked against the server's copy before anything
  is written, and every write is conditional on the etag the agent read.
  Presets `read-only`, `own-agenda` and `assistant`. Google Calendar is not
  reachable this way (Google refuses app passwords over CalDAV): it is the
  `google-calendar` plugin. ADR google-calendar-through-an-oauth-broker, D5.
- **Google Calendar.** A new plugin, `google-calendar` (0.1.0), relays Google's
  official Calendar MCP server: list the calendars, list, search and read
  events, suggest a time, create, change and delete events, answer
  invitations — one resource per calendar. Inviting people of the company and
  people outside it are separate permissions (each calendar's internal
  domains decide), and so are letting Google email the guests of a change,
  and deleting. Presets `read-only` and `assistant`. The scopes are the
  narrowest that cover the tools, never the full calendar scope. ADR
  google-calendar-through-an-oauth-broker.
- **OAuth brokers.** An instance can be enrolled with an OAuth broker
  (`oauth_brokers.<name>.url` and `.key`, the key a secret like every other;
  `.providers` optional): a service that owns the OAuth client at a provider
  offering no key and no dynamic registration, runs the sign-in and keeps the
  refresh tokens. The instance keeps a grant id and a short-lived access
  token; the provider's data never goes through the broker. A plugin whose
  broker is not configured is listed as not configured, with the reason; a
  broker that is down shows as the broker's failure, never as an expiry. The
  contract a broker implements is the handbook page oauth-broker-contract,
  with a fake broker in the test kit.
- **SDK.** An `oauth2` spec names exactly one client source:
  `clientRegistration` or `broker: { provider }` (`OAuth2BrokeredSpec`,
  `isBrokeredSpec`, `PluginRegistry.brokerProviders()`).

## [2.0.0-alpha.9] - 2026-10-27

### Changed

- **Gmail is no longer experimental, and no plugin can be.** A mission that
  accepts Gmail permissions now lists Gmail's tools to the agent's MCP client
  (they were left out before, so the agent saw none). Gmail accounts appear
  on the mission form, in the reference and in the management door's
  `list_my_connections` like any other; the "Show experimental services"
  toggle and the "experimental" tags are gone. The Gmail plugin
  (`@vaubaan/plugin-gmail` 1.0.0, catalog 6) only drops the word from its
  descriptions. For plugin authors: `experimental` is removed from
  `definePlugin` and from `labels()`. For MCP clients: `list_my_connections`
  no longer answers `hidden_experimental`, and still accepts, and ignores,
  `include_experimental`. The public site's plugin pages and `/plugins.json`
  drop the `status` field. ADR no-experimental-plugins.
- **Dependencies.** better-sqlite3 13 for operators: the store's SQLite driver
  is now an N-API addon whose binaries ship in the package, so the image build
  no longer downloads one for the Node version, and SQLite moves from 3.53.2 to
  3.53.4. The database file, its WAL and the backups are unchanged; nothing to
  do on upgrade.
  For contributors: Vitest 5 (same projects `shared` and `isolated`, same
  commands, same tests) and TypeScript 6.0 (no configuration change).
  TypeScript 7 waits for typescript-eslint to support it (ADR typescript-7).

## [2.0.0-alpha.8] - 2026-10-26

### Added

- **A sign-in provider says when it was set up for another address.** After a
  restore on a new host, the sign-in page tells, under "Continue with
  <provider>", that the provider was set up for the former address and signs
  people in here once an administrator has registered this one at the
  provider (and to use the email and password meanwhile, with local
  accounts); Settings → Sign-in shows the callback to register and the setup
  checklist names the provider. A provider's state records the address at
  its save and at every passed test. ADR
  backup-carries-the-sign-in-configuration, amendment 2026-10-23.
- **Gmail's tools run, over IMAP.** The Gmail plugin (0.5.0, still
  experimental) exposes twelve tools: search threads with Gmail's own
  syntax, read a thread, download an attachment, list and create drafts,
  list and create labels, add and remove labels. Drafts are saved, never
  sent: the plugin reaches Gmail over IMAP and ships no SMTP client. Thread
  and message ids are the Gmail API's (hexadecimal).
  - A message without a plain-text part is read from its HTML, converted to
    text with its links kept (`html-to-text`); the text is capped at 20 000
    characters.
  - Each message lists its attachments; `gmail__get_attachment` returns one
    in base64, up to 5 MiB, and refuses a larger one.
  - A user label is addressed by its name, spaces and accents included
    (`Factures payées`, `Projets/Été`).
  - `gmail__create_label` creates a user label, under the new risk
    `gmail.label-create`, which is in the `developer` preset (catalog 5).

  ADR gmail-over-imap-with-an-app-password and its amendment.

- **What a mission creates, it reaches.** A mission that creates a resource
  through the gateway (`miro__board_create`, `fly__create_app`,
  `railway__create-project`, `resend__create_domain` / `create_segment`,
  `upstash_redis__create_database`) reaches it right after the call, whatever
  its resource scope: before the answer leaves, the plugin reads the new
  resource from the call's answer (new optional SDK hook `createdResources`,
  required with `resourceCreatingTools`), the gateway records it on the
  account and adds it to the mission's selection. The mission page marks it
  "created by this mission", the mission's activity says it "reached a
  resource it created", and the audit records `mission-resources-added`
  (cause `created-by-the-mission`). A resource first seen less than 15 minutes
  ago is no longer marked stale by a discovery that does not list it yet (Miro
  lists a new board minutes late). Migration `0024` (`mission_resources.source`,
  `connection_resources.first_seen_at`). Plugins: Fly 0.3.0, Miro 0.4.0,
  Railway 5.1.0, Resend 0.5.0, Upstash Redis 3.2.0. ADR
  created-resources-join-the-mission.

- **A mission is edited after issuance by its creator, same key.** "Edit
  mission" on the mission page opens the creation screen prefilled with the
  mission: its name, end date, accounts, resources (a board created after
  issuance can now be added), permissions with their limits, rate window and
  "ask me first" all change in one edit; the period does not (duplicate the
  mission for another one). Saving lists every change before → after with what
  it means — a limit already used up, a permission removed and the requests it
  closes, a resource no longer reached. The edit is judged by the creation's
  own check on what moves only, applies at once to the same token, session and
  counters, closes the claims and approval requests about a removed
  permission, and leaves one `mission-changed` entry in the activity with each
  section before and after. A connected app cannot edit a mission. API:
  `POST /api/missions/:id/edit` and `…/edit/preview`. ADR
  mission-editable-after-issuance, superseding
  mission-limits-editable-after-issuance.

### Changed

- **Runtime: Node 26.** The image is built on `node:26.12.1-bookworm-slim`
  (pinned by digest, as before), CI and the release run Node 26, and
  `engines` asks for Node 26 and npm 11; `@types/node` follows (26.x).
  The native addons (`better-sqlite3`, `argon2`, `ssh2`'s `cpu-features`)
  load from their prebuilt binaries for the new ABI. An operator who runs
  the published image has nothing to do: pull the new tag and restart, the
  store and the configuration are unchanged. Running from source needs Node 26. ADR docker-image-and-config-format, amendment 2026-10-26.
- **Gmail connects with an app password.** A person creates an app password
  named "Vaubaan Gateway" in the Google Account of the mailbox (2-Step
  Verification on) and pastes it with the address; the gateway signs in over
  IMAP before storing it. No Google Cloud project, consent screen or
  redirect URI any more: the `redirect_uri_mismatch` of the OAuth way is
  gone with it. **A Gmail account connected by OAuth runs nothing until its
  owner reconnects it** with an app password (same account, resources and
  shares); its page and its discovery say so.

- **The `resource-not-in-mission` hint and the "Every resource known now"
  choice say both ways a resource joins a mission.** The hint of a mission
  with an explicit list, the setup kit, the issuance form's "Every resource
  known now", the management door's instructions and Miro's refusal of an
  unknown board say that a resource the mission creates through the gateway
  is reached at once, and that any other one is added to the same mission by
  its creator with "Edit mission" (same key), instead of a new mission being
  needed.

- **Dependencies.** Next.js 16.4.2, js-yaml 5 (the risk catalogs are read
  with the same safe schema: JavaScript, local and binary tags and complex
  keys are refused), imapflow 2.5.6 for Gmail; ESLint 10 for contributors.

- **The image carries `LICENSE` and `NOTICE`** at `/app`, as a redistribution
  under Apache-2.0 should.

### Removed

- **OAuth clients declared by an administrator.** Gmail was their only user:
  the OAuth client form of a connect page, the setup checklist's "OAuth
  clients" step, the management door's `setup.company_apps`, the route
  `POST /admin/provider-apps/<provider>`, the stored `provider_apps.*`
  settings (deleted by a migration), and the configuration keys
  `providers.<id>.*` / `VAUBAAN_PROVIDER_<ID>_<FIELD>`, which are no longer
  read: an instance that still sets them starts and logs a warning naming
  each one. In the plugin SDK, `appConfigFields`, `ProviderAppConfig`,
  `ConnectionContext.appConfig`, `CLIENT_ID_FIELD` and `CLIENT_SECRET_FIELD`
  are removed, and an `oauth2` spec must declare `clientRegistration` (the
  gateway registers its own client, as for Miro).

### Security

- **nodemailer 10.1.7** (from 10.1.0): three address-parser advisories of
  2026-10 (GHSA-85x2-q946-cp5h, GHSA-8c8m-p3m8-cjg8, GHSA-m943-m63m-w62w),
  which the dependency audit gate reported.

## [2.0.0-alpha.7] - 2026-10-23

### Changed

- **The project's telemetry collector is published, and the placeholder gate
  is gone.** `https://telemetry.vaubaan.com/v1/reports` now answers, and an
  instance whose administrator turns telemetry on sends its reports there
  (or to `telemetry.collector_url` when set) instead of reading "On, but
  nothing is sent". Telemetry stays off by default; while it is off nothing is
  sent and no statistics are read. The client has two gates, disabled and
  sending: the `placeholder-collector` state, `isPlaceholderCollector` and the
  `placeholderUrl` option of `@vaubaan/telemetry` are removed. ADR
  telemetry-collector-shape, amendment of 2026-10-23.

## [2.0.0-alpha.6] - 2026-10-23

### Changed

- **The interface takes a shadcn-near-default skin and a path bar.** Slate
  neutrals, a sky accent, 13 px text, 36 px rows, in both themes; the values
  of the tokens change, not their names. Above every page, a bar says where it
  is — this gateway, the section, the page's crumbs and title — and holds the
  theme toggle and the person, which leave the side navigation. The local
  navigation of Settings and of the Reference is a row of tabs under the bar,
  not a column. ADR shadcn-near-default-skin-and-path-bar.

- **The accounts without owner are the last region of Accounts**, for an
  administrator, shown only when at least one account needs an owner. Settings
  loses the "Accounts without owner" entry; `/admin/connections` redirects to
  `/accounts#without-owner`, and the setup checklist still leads there when it
  matters. ADR ownerless-accounts-live-on-the-accounts-page.
- **The setup checklist no longer asks for a service nobody uses.** While no
  OAuth client is declared, the "OAuth clients" step is absent instead of
  reading "Gmail is not: nobody can connect…" for good; once one is declared,
  the step lists it, done. The connect page of the service keeps saying what
  it needs. ADR setup-checklist-lists-only-what-is-needed.
- **Connected apps says how an app connects.** The page's one action, "Connect
  an app", leads to a region with the management door's address, the Claude
  Code command and what follows (sign-in, consent); Registered apps says that
  apps register themselves and nothing is created there.
- **A service is shown by its brand icon, monochrome.** Accounts, the connect
  picker, Reference and an account's page mark a service with the icon its
  plugin declares (`ProviderPlugin.icon`, the path of one SVG on a 24-unit
  grid, filled with the secondary ink on a neutral fill — never coloured),
  in place of two letters on a hue. Every shipped plugin declares one
  (twelve from Simple Icons, CC0 1.0; Context7 and SSH drawn by hand) and
  takes a patch version; a plugin without an icon still shows its two letters.
  The hues now mean a person. ADR service-icons-declared-by-the-plugin.

## [2.0.0-alpha.5] - 2026-10-23

### Changed

- **The audit stores the accepted-risk snapshot once per distinct set and the
  remaining budget of the touched risks only — about 98% fewer audit rows per
  call.** A call entry still carries the mission's accepted risks at call time,
  but entries under the same accepted risks share one stored copy, and its
  per-risk rows are the risks the call touched. On a mission holding about 100
  risks a call wrote about 17 KB of audit rows; it now writes a couple of hundred
  bytes. Entries written by an earlier version are not rewritten (the audit is
  immutable): they read as before and leave with the retention. Schema
  migration 0022. ADR audit-risk-snapshot-stored-once.
- **The scheduled backup is compressed before it is encrypted.** Backups are
  now written in format `vaubaan-backup` v2: the store copy goes through
  Brotli (quality 4, from Node's own `zlib`), then is encrypted exactly as
  before (AES-256-GCM in 1 MiB chunks, a key derived from the master key, here
  with its own HKDF label). On a store made mostly of activity rows the object
  is about four times smaller (22.9 MB → 5.4 MB in 0.3 s). The header declares
  the store's size: the restore refuses one above `restore.max_mb` before
  decompressing anything, and stops a file that decompresses past its declared
  size. `restore` (the command and the first boot) reads both v1 and v2
  backups; a v2 backup does not restore on 2.0.0-alpha.4 or earlier. The
  backup report gains the store's size beside the object's (Settings →
  Encryption, `store_bytes` in the `/healthz` `backup` object); the
  `x-amz-meta-sha256` of the object is still the hash of the uploaded bytes.
  ADR scheduled-encrypted-backup-to-object-storage, amendment 2026-10-23.
- **Activity loads earlier lines as you scroll.** The record showed 50 lines
  and hid the rest behind a small "Earlier" link. Reaching the end of the list
  now appends the next 50 to the same table, with the filters kept, up to
  1,000 lines per address; a "Load earlier" button does the same without
  JavaScript or from the keyboard, and the end of the record says "No earlier
  activity". The detail of a line loaded later opens without losing the lines
  already loaded, and `?cursor=` links still open the record at a position.

## [2.0.0-alpha.4] - 2026-10-23

### Added

- **Scheduled, encrypted backup to S3-compatible storage.** Set the
  `backup.s3.*` keys (endpoint, region, bucket, prefix, path-style, access key)
  and the gateway backs itself up on its own schedule (`backup.every`, 1h to
  24h, from `backup.at`, UTC), keeping the `backup.keep` newest. Each backup is
  the `backup` command's copy, encrypted under a key derived from the master
  key (AES-256-GCM in chunks, HKDF; the file names the key versions it needs),
  restored into a temporary file and checked — integrity, schema, every sealed
  secret opened — before it is uploaded; one that fails is not uploaded and the
  failure is recorded. Settings → Encryption shows the latest backup and the
  latest failure, `GET /healthz` gains a `backup` object (no endpoint, bucket or
  credential) for an external checker, and the activity records each run. The
  `restore` command and the first-boot restore take these backups as they take
  a plain copy, with the SHA-256 of the object. Not yet tried against a real
  bucket. ADR scheduled-encrypted-backup-to-object-storage.

### Changed

- **Disconnecting an account takes that account only out of its missions.**
  A mission that uses several accounts keeps running on the others, with its
  keys, its limits and what it counted; calls through the disconnected account
  are refused with a new code, `connection-revoked`, whose hint says it never
  comes back, to keep using the other accounts, and to ask the mission's
  creator for a mission on the account that replaced it (git through the
  gateway reads the same). Its tools leave `tools/list`; the catalog marks it
  `lost`. Removing someone's access to one account does the same, until an
  access is given again. A mission whose every account is gone, a mission
  whose creator was deactivated, and one under an access narrowed to less
  than it uses still stop as a whole. The mission page says which account no
  longer serves and whether it comes back ("Lost an account" in the lists),
  `list_my_missions` carries `lost_connections`, and the audit records
  `mission-connection-lost` naming who disconnected. Nothing is ever added in
  a lost account's place. Before, one disconnected account stopped every
  mission that used it, whole and for good. ADR
  orphaned-missions-and-ownerless-connections, amendment 2026-10-21.
- The bootstrap kit's instructions list the new refusal code. The community
  collector's schema (`deploy/collector/schema.sql`) accepts it in a decision
  report: apply the file again on the collector, and deploy the website,
  before instances of this version report usage statistics.
- An account connected through the GitHub App of earlier builds
  (`app-install`) is reconnected with a token on the same account, its old
  credential never read — now covered by a test.
- **Miro connects through Miro's own MCP server, with one click and Miro's
  consent — no Miro app to create, nothing to paste.** The Miro plugin
  (0.2.0) rewraps Miro's official MCP server (`https://mcp.miro.com/`): the
  person signs in at Miro, chooses a team and allows the gateway, which
  registers its own OAuth client at Miro the first time someone connects. It
  works in a Miro Enterprise organisation that allows approved apps only, once
  its administrator has enabled Miro's MCP server. The tools are Miro's
  (canvas read and drawing as SVG, comments, images, prototypes, tables, a
  new board), each acting on a board of the mission; an update of what is
  drawn may delete, so it needs the deletion permissions and, in the
  facilitator preset, asks first. ADRs miro-rewraps-the-official-mcp-server,
  oauth-client-registered-by-the-gateway.
  **After the upgrade, Miro accounts connected with the access token of a
  Miro app run nothing until their owner reconnects them from Accounts** (the
  button now leads to Miro); their missions keep their permissions and
  presets, and their agents read the new tool list (the 30 tools of the REST
  plugin are gone).
- **The Miro tools follow Miro's real tool list** (plugin 0.3.0, catalog 3).
  The sign-in and Miro's tool list were verified against a real Miro account
  on 2026-10-23 (the tool calls themselves have not run live yet): the
  plugin's list is now Miro's, captured, and every tool takes Miro's own
  argument names (`canvas_search` searches by `patterns`, `table_create`
  takes `table_title`, `prototype_create` takes its screens as
  `html_contents`, `table_update_view` a `layout`…), with the optional ones
  Miro added. The fields in which Miro asks an agent to describe its own
  environment (`invocation_source`, `is_repository`) are never offered to
  agents nor sent. Six tools are added on a board of the mission: the space
  it is in, its title and description, who can open it, sharing it,
  changing someone's role on it, and a narrated walkthrough (boardcast). Each
  has a new permission; **sharing a board is its own permission, in the
  facilitator preset only, and asks first**; read-only and scribe never see
  who can open a board and never share one. Discovery now lists every board
  of the team, page by page (it would have stopped at 20, and read none from
  Miro's answer). Tools that hand out an upload address, and the space,
  section, blog-post, move and restore tools, stay out. ADR
  miro-rewraps-the-official-mcp-server, amendment 2026-10-23.
- **A service whose sign-in accepts dynamic client registration needs
  nothing from an administrator.** The gateway registers its own OAuth client
  there (named after the instance's host), keeps it sealed in the instance
  settings, reuses it, and registers again when the service rejects it or
  the public URL changed. Gmail still needs its client declared.
- **The connect page shows the reason a plugin gives for refusing a key**,
  in the plugin's own words ("the token is not limited to the organization
  'acme'…"), instead of a bare HTTP status; a provider's own text is still
  never shown. A refused OAuth sign-in now shows the protocol code only, never
  the service's description.

### Fixed

- **The second factor's codes copy in one click.** The recovery codes shown
  after an enrolment are one block with a copy button, and the secret's copy
  button gives it without the spaces it is shown with.
- **A Vercel token scoped to some projects connects.** Vercel refuses such a
  token every team-level read, and the connection used to fail on reading the
  team; it now lists the projects the token reaches. The `team_id` field is
  still the id of the team that owns them.

### Security

- **Fresher base images.** The image is built on `node:22.23.4-bookworm-slim`
  (was 22.23.3), whose Debian layer carries the seven `perl-base` fixes of
  `deb12u4`; their reviewed exceptions are gone from the image scan. The
  Caddy of `deploy/compose.yaml` stays 2.11.7, at its rebuilt digest.

## [2.0.0-alpha.3] - 2026-10-21

### Added

- **Google and Entra ID as presets of "Add a sign-in provider."** Beside OpenID
  Connect, GitHub and local accounts, two buttons fill the form in — Google's
  issuer, or the Entra tenant (its ID or domain, from which the gateway writes
  the issuer), the claim names, the admission rule that fits (a Workspace
  domain or invited people for Google, everyone of the tenant for Entra) — and
  spell out where to register the client, step by step, with the redirect
  address to paste. What is saved is an OpenID Connect provider, as before; a
  provider saved from a preset is edited with the same fields.
- **The backup carries the sign-in providers and the admin rule.** A copy made
  by the backup command now holds, beside the store, the sign-in providers set
  by the environment (client secrets sealed under the master key) and the admin
  rule, so a gateway restored on another host signs its people in as before.
  Restored, they are providers of the store, edited in Settings → Sign-in; the
  new host's environment adds its own and wins on a shared id. The identity
  provider must still accept the new host's callback address. ADR
  backup-carries-the-sign-in-configuration.
- **Recovery by the master key, loudly.** A gateway nobody can administer any
  more (a provider misconfigured, the last administrator's second factor lost,
  a restore on a new host) is recovered at `/admin/recover` by whoever holds
  its master key: the key file is read in the browser and never sent — the page
  proves holding it against a single-use challenge —, and the recovery names
  one administrator and nothing else. It is audited
  (`administrator-recovered`), mailed to the administrators when the gateway
  sends mail, and shown on every page for thirty days.

- **Test a sign-in provider beside your session.** "Test" opens the provider
  in another window, runs its sign-in to the end, and signs nobody in: the
  result page shows what the provider returned and the verdict a sign-in would
  get (administrator, user, or refused and why). During the setup, the tested
  identity can be made the first administrator from there.
- **Sign-in providers are switched on and off.** A provider added in
  Settings → Sign-in is off until a test passes, then switched on; the sign-in
  page offers only the providers that are on. Switching one off ends its
  people's sessions, never yours, and is refused when it is the last way in of
  every administrator. Providers saved before this version stay on.

### Changed

- **One way of connecting per service, a pasted token wherever the service
  offers one.** GitHub, Supabase and Railway connect with a token the person
  makes (for GitHub, a fine-grained token); Gmail keeps OAuth, its client
  declared by an administrator on Gmail's own connect page. **After the
  upgrade, an account connected through the GitHub App or a Supabase or Railway
  OAuth app runs nothing until it is reconnected with a token** — this includes
  the account the gateway's git remote pushes with. A push refused by GitHub
  with a 403 now says the token lacks write access to the repository. ADR
  one-place-to-authorize-services-token-first.

- **A second factor for everyone, whatever the sign-in provider.** Every
  sign-in now ends with the gateway's own code (an authenticator app, recovery
  codes shown once), enrolled at the person's first sign-in — through OpenID
  Connect and GitHub too, not only local accounts. **After the upgrade, every
  person is asked to enrol one at their next sign-in.** An administrator may
  waive it for a provider whose directory enforces its own (Settings →
  Sign-in): outright, or, for OpenID Connect, only when the provider's token
  says it asked one (`amr` contains `mfa`, as Entra ID and Okta send) — never
  for administrators. The factors local accounts already had move to their
  people at the first start. An administrator resets anyone's factor from
  People.

- **The setup ends by an explicit step.** "Finish setup" on the setup page
  revokes the install token, once the encryption key was handed over and an
  administrator can sign in. A sign-in no longer revokes it: an instance whose
  token is still active keeps showing the step until an administrator takes it.

- **The administrators live in the instance.** Who administers a gateway is
  kept in its store and changed from Administration → Users ("Make
  administrator", "No longer administrator", a group of a sign-in provider,
  pending addresses), audited. `admin.emails` and `admin.group` become
  optional: the first start of this version applies them once, while the store
  names nobody — **an instance upgraded from an earlier version keeps every
  administrator it had** — and a rule changed afterwards is shown, never
  applied by itself. Without a rule, the setup names the first administrator:
  the local account it creates may have any address. An act that would leave
  no administrator a way in (unmaking, deactivating, removing a provider) is
  refused, and removing a provider no longer signs its remover out. A start
  with no administrator, no rule and no bootstrap token is refused. ADR
  administrators-live-in-the-instance.

- **The image carries `LICENSE` and `NOTICE`** at `/app`, as a redistribution
  under Apache-2.0 should.

### Removed

- **Company apps.** The GitHub App, its manifest flow and installation
  verification, `github__mint_install_token` (its two risks deprecated in the
  GitHub catalog v9), the Supabase and Railway OAuth apps, and the Company apps
  page of Administration.

### Fixed

- **GitHub is refused as an OpenID Connect provider, with the way out.** GitHub
  speaks OAuth, not OpenID Connect: an OpenID Connect provider at
  `https://github.com` used to be saved, then fail every sign-in with "The
  identity provider could not be reached". The form in Settings → Sign-in, and
  `sign_in.<id>.kind: oidc` or `idp.issuer` at boot, now refuse any github.com
  address with "GitHub is not an OpenID Connect provider: choose the GitHub
  kind", and the form's help says so. The GitHub kind is unchanged.
- **The OpenID Connect form checks the issuer before saving.** A new issuer's
  discovery document (`<issuer>/.well-known/openid-configuration`) is fetched
  first; the provider is not saved when there is none, when it names another
  issuer, when it is not a discovery document, or when the gateway cannot reach
  it — and the form says which. The configuration file is not checked over the
  network at boot.

## [2.0.0-alpha.2] - 2026-10-19

### Added

- **"Everything I hold on this account"**, a preset the instance offers on every account
  next to the service's own, in the mission form and on the management door
  (`connections[].preset: "everything-i-hold"` of `preview_policy` / `issue_mission`). It
  writes out, at preview and at creation, every permission the creator may allow on that
  account that the selected resources can reach — an environment-qualified one only when
  a selected resource carries that label, deprecated ones left out, the uncategorized
  writes included — each with the service's rate ceiling, a daily limit from one
  documented rule (the largest a preset of the service gives it, else by severity) and
  "runs freely". The preview says how many permissions, the most severe, the critical
  ones and the uncategorized writes by name (notice `everything-i-hold-expanded`); the
  mission stores the explicit list, and a later change of what the creator holds does
  not widen it. `list_my_connections` lists it with `built_in: true`, and `get_catalog`
  with a `connection_id` writes it out. ADR `preset-everything-i-hold-expands-explicitly`.
- **A resource an agent creates through the gateway is known at once.** After a
  call that created an app on Fly (`fly__create_app`), a project on Railway
  (`railway__create-project`), a domain or a segment on Resend, or a database on
  Upstash Redis succeeds, the gateway looks for the account's resources again
  right after answering — the same merge as "Refresh" on the account page, so
  names, labels and hidden flags are kept and the account's default environment
  applies. A mission given the whole account reaches the new resource from its
  next call. The account page says when the last check followed such a call
  ("after a call of `fly__create_app`"), and Activity records it as "refreshed
  what an account reaches · after a call that created one". The agent is not
  kept waiting; a burst of creations makes at most two lookups. Plugins declare
  these tools in `resourceCreatingTools` (plugin SDK); Fly 0.2.0, Railway 4.3.0,
  Resend 0.4.0, Upstash Redis 3.1.0.
- **Local accounts: a sign-in provider that lives in the instance** (ADR
  `local-accounts-sign-in-provider`). A provider of kind `local`
  (`sign_in.<id>.kind: local`, or "Add local accounts" in Settings → Sign-in)
  keeps an email and a password per person — hashed with argon2id, twelve
  characters at least, ten wrong passwords in fifteen minutes locking the
  account for fifteen —, always "invited only": an invitation now also makes
  the single-use, fifteen-minute link through which the invited person creates
  their account, and People hands a password-reset link over the same way. A
  **second factor** (a code from an authenticator app, eight recovery codes
  shown once) is set up from Settings → Security, replaced or removed there,
  and **required for an address of `admin.emails`**: that person enrols it
  during their first sign-in. An administrator resets a person's second factor
  from People. The setup checklist creates the first administrator's account
  for an address of the admin rule; its first sign-in retires the bootstrap
  token. New configuration block **`mail.*`** (`VAUBAAN_MAIL_SMTP_HOST`,
  `_SMTP_PORT`, `_SMTP_USER`, `_SMTP_PASSWORD`, `_FROM`, `_TLS`): with a relay
  the invitation and reset links are mailed, and "Forgot your password?" on the
  sign-in page sends one; without it the links are handed over by an
  administrator. The telemetry profile counts the kind `local` with the
  others. Dependencies: `libsodium-wrappers-sumo` replaces
  `libsodium-wrappers` (same vendor and version; argon2id), `nodemailer`,
  `uqr`.
- **The setup link fills the bootstrap token.** Whoever installs a gateway can
  hand the operator `/admin/bootstrap#token=<token>`: the page reads the
  token from the fragment (never sent to the instance, so it reaches neither
  the access logs nor a referrer), fills the field and takes the token out of
  the address bar; nothing is submitted without the click. `?token=` is read
  too, for a link built the older way.

### Changed

- **A member of the admin rule's group is admitted at sign-in**, as an address
  of `admin.emails` is (ADR `sign-in-providers-admission-and-admin-rule`,
  amendment of 2026-10-19). An instance whose provider is "invited only" and
  whose admin rule moved from `admin.emails` to `admin.group` no longer locks
  its administrator out.

### Fixed

- **The generated master key on an empty volume.** With `VAUBAAN_MASTER_KEY_GENERATE=1`
  and a key file in a directory that does not exist yet (`VAUBAAN_MASTER_KEY_FILE=/data/keys/master.key`),
  the first start refused with `ENOENT` (exit 78). The generation now creates the missing
  parent directories (mode 0700; an existing directory is left as it is) and writes the
  key 0600 as before; a parent that is not a directory or cannot be created is still a
  configuration error naming the file (exit 78). The same holds for the key handed to the
  setup page to restore a copy on a new host.

- **The git remote accepts an annotated tag.** A push of `git tag -a` was
  rejected with "cannot be reviewed: it has no history in common with …": the
  review compared the tag object itself, which has no commit history. A tag is
  now reviewed through the commit it points at, annotated or lightweight, under
  the same `github.tag-write`; a tag of a commit no branch reaches is still
  refused with the same words, and a tag that names no commit is refused too.
- **The Settings icon is a gear.** It was a hub with eight rays, nearly the
  theme toggle's sun.

## [2.0.0-alpha.1] - 2026-10-18

The first release of the on-prem gateway. It replaces the earlier hosted product
(last release: tag `v4-final`) and shares no database with it: an instance starts
empty, and a one-shot importer carries an organization of the hosted product into
it (below). The notes below describe what the gateway does;
"Changed" and "Removed" are written for a reader who knew the hosted product.

**Words.** The interface speaks to people in its own words, and these notes use them
for what a person sees: an **account** (the protocol's _connection_), an **access**
(_share_), a **permission** (_risk_, by its `RiskId`), **limits** (_budget_: quota and
rate limit), **runs freely / ask me first** (_gate_ `auto` / `approval`), a **key** and
a **machine key** (_mission token_: member token, named token), **Replace key**
(_rotate_), **Waiting for you** (_requests_: an approval request, a claim), a
**connected app** (_delegation_), **Activity** (_audit_), a **teammate** and a **team**
(_mission member_, _group_), an **administrator** (_operator_), a **service** and its
**company app** (_provider_, _provider app_). MCP tool names, refusal codes, risk ids,
catalog files, API fields, database columns and configuration keys keep the protocol's
names, and the notes about them do too.

**Upgrade notes** — only for an instance that already runs a build made from the
`v5` branch:

- **Signed-in sessions now end after an hour without a request** (eight hours at most,
  as before). Nothing to configure; once, after the upgrade, everybody signed in more
  than an hour earlier signs in again. At start, the instance now logs an error when
  the configured master keys do not open what the store holds. A self resource (`VAUBAAN_SELF_RESOURCES`) whose
  provider is not a plugin id now stops the start (exit 78): check its spelling.
- **The `developer` preset of GitHub no longer hands out tokens; the gateway is
  the git remote.** Schema migration `0015` applies at start. Missions issued
  before keep their policy (it is stored, not derived from the preset), mint risks
  included. A new mission from `developer` holds `github.git-push` (runs freely)
  and `github.force-push` (asks first) instead of the two
  `mint-install-token-*` risks: point the agent's git at the instance with the
  setup kit's new step 4. If a reverse proxy in front of the instance caps request
  bodies or buffers them, lift it for `/git/` (a push body is the pack, up to
  `git.max_pack_mb`).
- **A sign-in provider anyone can hold an account at needs an admission rule.**
  Schema migration `0014` applies at start. If `idp.issuer` is
  `https://accounts.google.com` or a Microsoft multi-tenant or personal-accounts
  issuer and `idp.allowed_email_domains` is empty, the instance no longer starts:
  it admitted anyone with such an account. Set the domains, or
  `idp.invitation_only: true` and invite people on Settings → People. Everything
  else about `idp.*` is unchanged, its callback included (`/auth/callback`). An
  address of `admin.emails` outside the allowed domains is now admitted.
- **The gateway sets its own security headers.** If your reverse proxy adds
  `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`,
  `Referrer-Policy`, `Permissions-Policy` or `Strict-Transport-Security`, remove
  them (the reference `deploy/caddy/Caddyfile` no longer sets any): a browser
  enforces two policies together.
- **`admin.group` names its provider once there are several.** With one provider
  the bare group name keeps working; to add a second provider, write it
  `<provider>:<group>` (`idp:gateway-admins` for the provider of `idp.*`).

- **Page addresses follow new words; old links keep working.** Accounts are under
  `/accounts`, what waits for you under `/waiting`, the activity record under
  `/activity`, the reference of each service under `/reference`, settings under
  `/settings`, and `/` is the home. What a colleague gave you access to is a region of
  `/accounts` (it was `/shares`), and connected apps are `/settings/connected-apps` (it
  was `/delegations`). Every earlier address answers with a permanent redirect, a form
  post included. **The callback registered at a service does not move**:
  `/connections/callback/<provider>` is still the URL of your GitHub App and of your
  OAuth apps; change nothing there. `/mcp`, `/mcp/manage`, `/r/<id>`, `/api/**`,
  `/oauth/**` and `/admin/**` are unchanged, and so are tool names, refusal codes, risk
  ids and configuration keys.
- **Sign in once before you change the identity provider.** Starting the new image
  applies schema migration `0011` (forward-only: an older image refuses to start
  on the migrated database). A user is now identified by the issuer of their
  sign-in and their subject, and the accounts that exist are bound, all at once, to
  the issuer of the first sign-in that follows the upgrade. Let one person sign in
  with the identity provider you use today; change `idp.*` afterwards if you must.
  Changing it in the same step binds every existing account to the new provider.
  There is no tool to move an account to another issuer.
- **Stray arguments are now refused.** The Cloudflare DNS, Vercel, Railway and
  Supabase plugins refuse a call that carries an argument its tool does not
  declare, naming the argument; they used to forward it or drop it. An agent that
  pads its calls with fields of the provider's own API (`target` on
  `vercel__deploy_to_vercel`, `project_id` beside `projectId`) must stop. The
  versions the plugins carry today are listed under "Added", below.
- **Railway: `deploymentId` and `threadId` are refused.** Neither can be tied to the
  mission's project, and the Railway credential reaches every project of the
  workspace, so the gateway no longer forwards them: `railway__get-logs` takes
  `serviceId` and `environmentId` and reads the latest deployment, and every
  `railway__railway-agent` call starts a new conversation. The tools no longer list
  the two arguments. The Railway plugin is `4.0.0`.
- **Railway: refresh the resources of each Railway account once.** A `serviceId` is
  checked against the services recorded for the mission's project at discovery; a
  project discovered by an earlier build has none recorded, and a call that names
  a service is refused until an owner presses "Refresh" on the account's page.
- **Disconnecting an account now withdraws the authorization at the service, where
  the service allows it.** Schema migration `0012` (forward-only, one nullable column).
  For Supabase (and the experimental Gmail plugin) the gateway asks the service to
  revoke the OAuth authorization and tells you whether it confirmed. For every other
  service it cannot, and says so before and after: the dialog and the page of the
  disconnected account tell you where to remove it by hand — uninstall the GitHub App,
  revoke the app in your Railway account, delete the API key for Vercel, Stripe,
  Cloudflare, Upstash and Resend, remove the public key for SSH. Accounts disconnected
  before this build asked nothing of the service: their page says to remove the
  authorization by hand.
- **Mission keys are stored as a SHA-256 digest; keys you already handed out keep
  working.** Nothing to do, and no schema migration. A key (a mission token) issued by
  an earlier
  build is stored as an argon2id hash: it still authenticates with the same Bearer,
  and its first successful call replaces the stored hash by the digest (one `info`
  log line, `mission token moved to its sha256 digest`). Until that first call, and
  only for such a token, wrong secrets replayed on its prefix are still throttled
  (429). **Do not go back to an older image after this one has served calls**: it
  reads argon2id only and would refuse every token that has been moved or issued
  since.
- **A connected app now ends 90 days after the consent.** An application you
  authorized (Settings → Connected apps) used to stay authorized for as long as it
  renewed its token. It is now refused 90 days after you consented, whatever it renewed,
  and sends you to the consent screen again; the missions it prepared are untouched.
  **Consents given more than 90 days ago stop at the first renewal after the upgrade.**
  The page shows the date for each. Administrators set another duration with
  `oauth.delegation_max_lifetime` (`VAUBAAN_OAUTH_DELEGATION_MAX_LIFETIME`).
- **One request per call that asks first.** A call that needs several permissions set
  to "ask me first" used to ask the creator once per permission, with a refused replay
  in between. It now drops one request that lists them all; approving it approves the
  call, and "Let it run freely until the reset" applies to each listed permission. The
  `approval-required` refusal carries `risk_ids` next to `risk_id`. Schema migration
  `0013` (forward-only). Requests that are open when you upgrade keep the one permission
  they named: approving one approves that permission, and a call that needs more gets a
  new request covering it.
- **`retention_days` also purges the session history.** The events of a mission's
  timeline older than the retention are deleted with the audit entries of the same age,
  and so are the counters of periods that ended longer ago. The counters of the current
  period, the gates opened in it and the credits granted in it are never purged. **The
  first start of this image deletes that history on an existing instance**: raise
  `retention_days` before you upgrade if you want to keep more than 90 days of it.
  The retention is 90 days unless `retention_days` says otherwise (instance
  configuration); a new instance starts empty, so nothing is deleted on its first day.
- **The plugin test kit proves "what is executed is what was classified" by running
  the plugin.** `assertIdentifiersRefused` feeds hostile identifiers to every string
  argument of a plugin's samples, through `classify` and through `execute`; every
  shipped plugin and the template run it, and a plugin whose tests do not is refused.
  A plugin author adds one test to `plugin.test.ts` (see `plugins/README.md`).
- **A preset never hands a write token without asking first.** A plugin now declares
  which of its token-handing risks are read-only (`TokenHandout.readOnlyRiskIds`); every
  other one is treated as write, and a plugin whose preset leaves a write one on `auto`
  is refused at load. GitHub is unchanged: the Developer preset still hands the clone
  token (read-only) freely and the push token after the creator's yes. Reference says
  "hands a read-only token" or "hands a write token".
- **Two accounts of one service in a mission: the refusal says why.** The rule is unchanged (one account per service); the message now names both accounts, says that permissions and limits are counted per service, and says to create a second mission.
- **An owner of an account can close the missions that stopped on it for want of an
  owner.** The account's page lists the missions that use it — name, who created it,
  its state — and offers "Close" on one that stopped that way, which stops it for good
  (you type its name). A mission that runs is still its creator's alone.
- **"Give access" lists the missions an access would bring back.** Giving access
  again to someone whose missions had stopped restores those missions at once, with the
  key their agent still holds. The dialog now names them, with who created each, and
  gives the access only once you have confirmed that list.
- **"Reset the count" resets the one permission that reached its limit.** It used to
  put every counter of the mission back to zero, so answering for one permission
  silently reopened any other that had reached its limit. Each has its own request.
  "Give back some calls" is unchanged: at most what the period used on that permission.
- **Activity shows more to two people.** A **teammate** on a mission now reads that
  mission's entries (calls, changes, requests) for as long as they are on it. An
  **administrator** now reads every entry of the instance, calls included, where they
  used to read administrative acts only. Neither is shown arguments — the record never
  holds them — nor the fingerprint that stands for them, which stays with the mission's
  creator and the account's owners.
- **Upstash Redis: a time to live and a move are deletions.** `EXPIRE` with any
  TTL, `SETEX`, `SET … EX`/`PX` (and `upstash_redis__set` with `ex` or `px`),
  `RENAME`, `LMOVE`, `SMOVE` and `RPOPLPUSH` now need `delete-data` next to
  `write-data`: a one-second TTL removes a key as surely as `DEL`. **A mission that
  holds `write-data` alone can no longer write a cache entry with a TTL**; add
  `delete-data`, which the Developer and Operator presets already carry. With the
  Operator preset, a TTL write on a prod database now waits for approval. The plugin
  is `3.0.0`, its catalog `5`.
- **Supabase: reading `auth`, `vault` or `storage` through SQL is a risk of its
  own.** `supabase__execute_sql` now needs `supabase[<env>].read-managed-schemas`
  on top of `supabase.read-data` when the query names a schema Supabase manages, and
  also when the gateway cannot read the query with confidence: a call to a function
  it does not know to be inert (any function of your application), `$$`, a
  parameter, a statement that is not a plain query. A mission that holds `read-data`
  alone keeps running plain queries on application tables; anything else is refused
  `risk-not-accepted` until its creator adds the risk. The **Read-only analyst**
  preset does not carry it; **Staging developer** does, on staging. Missions issued
  before this build do not hold it. The Supabase plugin is `4.0.0`, its catalog `4`.
- **Supabase missions.** A migration that changes a column type now needs
  `bulk-row-write` on top of the schema write. `supabase.row-write-one` is
  deprecated: it matches no call and grants nothing; missions and shares that name
  it keep working.
- **Supabase's "Staging developer" preset no longer reads the managed schemas.**
  `supabase[staging].read-managed-schemas` (the `auth`, `vault`, `storage` internals
  through SQL) is ticked on purpose now; missions already created keep the explicit list
  they were created with. Plugin `@vaubaan/plugin-supabase` 4.1.0, catalog 5.
- **Every catalog whose wording changed has a new `catalog_version`** (dated
  2026-10-14): cloudflare-dns 3, github 5, gmail 4, railway 4, resend 4, ssh 4, stripe
  5, supabase 5, upstash-redis 6, vercel 3. No id, vector, limit or gate moved.
- **A replaced machine key is answered `token-rotated`**, as a replaced personal key
  is (it was `token-revoked`, since the page revoked it before making a new one).
- **A sign-in can now be refused with `groups-unavailable`.** When the ID token
  carries no groups claim and the userinfo request fails, the sign-in is refused
  instead of signing the user in with no group. Sessions already open are not
  affected; trying again once the identity provider answers is the remedy.

### Added

- **An account carries a default environment for its unlabelled resources.** On the
  account's page, "Default environment for unlabelled resources" (none, or one of the
  environments the service's permissions know: `staging`, `preview`, `prod`…) gives
  every resource without a label of its own that environment, including the ones found
  later — a Fly organization or a Railway workspace no longer needs each new app labelled
  by hand before a mission can act on it. A resource's own label, the owner's or the
  service's (Stripe `test` / `live`), always wins; "none" keeps the earlier behaviour.
  Mission issuance, the execution door and `list_my_connections` (new
  `env_qualified_risks.default_env`) all read the same effective label. Owner only,
  recorded in the activity (`connection-default-env-set`); migration `0017` adds
  `connections.default_env`. ADR `connection-default-environment-label`.
- **A mission can be given a whole account, including resources found later.**
  Creating a mission, "Change" beside an account's resources now offers three
  choices, each explained in one line: _Every resource known now_ (the default,
  unchanged: a resource found later is not reached), _The whole account_
  (every resource of the account, today and found later, except the hidden
  ones) and _Only the ones I pick_. A mission given a whole account reaches a
  resource as soon as the account's discovery returns it — no new mission, no
  new key — and stops reaching one discovery no longer returns. The mission
  page, the setup kit, `list_my_missions` and the activity
  (`mission-issued`: `resource_scope` per account) say it. On the management
  door, `preview_policy` and `issue_mission` accept
  `resources: { scope: 'connection' }`; `all` keeps meaning "known now". A
  permission tied to an environment is checked against the resources known when
  the mission is created; a resource found later gets it once it carries its
  environment label, its own or the account's default (notice
  `later-resources-need-env-label`). Missions created
  before keep exactly what they reached. Schema migration `0018` applies at
  start (ADR mission-reaches-the-whole-connection-on-request).
- **A failed CI can be diagnosed through the gateway** (`@vaubaan/plugin-github` 3.3.0,
  catalog v8). `github__list_workflow_jobs` lists the jobs of a workflow run — name,
  status, conclusion, steps with their conclusions, link, start and end — and
  `github__get_job_logs` returns the log of one job as plain text, at most `max_bytes`
  (64 KiB by default, 1 MiB at most); `tail: true` keeps the end of the log, and the
  answer says when it was truncated. Both are reads of `github.read-meta` (two patterns
  added) under the App permission Actions (read), which the App already asks for. The
  log's short-lived download link is followed without the installation token and is
  never logged.

- Creators can add or remove mission permissions without replacing keys or
  resetting usage. Agents can explicitly request missing permissions after a
  refusal; the creator reviews and grants the edit or refuses it in Waiting for
  you. Requests are bound to the refusing key, deduplicated and rate limited.
- **The master key is generated by the instance and handed to the administrator.**
  With `VAUBAAN_MASTER_KEY_FILE=/data/master.key` and `VAUBAAN_MASTER_KEY_GENERATE=1`
  (`encryption.generate_master_key`), the first start writes the key file on the data
  volume (32 random bytes, base64, mode 0600) and boots; nothing to generate by hand
  before `docker run`. Nothing is generated once the store holds data — a missing key
  on an existing store stops the start (exit 78) — nor with `VAUBAAN_RESTORE_FROM`, nor
  for a key given by value. The setup then starts with one step, before the sign-in
  provider: "Download your encryption key", and the box "I kept it in a safe place —
  without it a backup of this gateway cannot be opened" to continue. Later,
  Administration → Encryption shows where the key comes from and offers "Download
  the key" to an administrator who signed in less than ten minutes ago. Every
  download is recorded in the activity (`master-key-downloaded`: who, when, from which
  page), never the key. `deploy/config/.env.example` ships with the generated key;
  `npm run gen-master-key` stays for whoever provides it. ADR
  `master-key-generated-and-handed-over-by-the-instance`.
- **Moving an instance to a new host without a shell: the setup receives the key.**
  With `VAUBAAN_RESTORE_FROM` set, an empty volume and no key file, the gateway
  starts in setup mode instead of stopping: `/healthz` says `setup`, every page leads
  to `/admin/bootstrap`, which asks for the bootstrap token and the key file the
  former instance handed out. The key is written on the volume, the copy is checked
  with it (hash, integrity, schema, every stored secret opens) and restored, and the
  gateway serves; a key that does not open the copy is removed again and the page
  says which check failed. Same ADR, amendment.
- **Restore, and moving an instance to another host.** `node apps/gateway/restore.mjs
<file or https URL> --sha256 <hex>` puts a copy made by `backup.mjs` back after
  checking its SHA-256, SQLite's integrity check, a schema this image can migrate (an
  older one is fine, a newer one is refused) and that the instance's master keys open
  every stored secret; `--dry-run` checks only; a store that exists is replaced only
  with `--force`, gateway stopped, and is kept aside, never deleted. A new instance can
  start from a copy with no shell: `VAUBAAN_RESTORE_FROM` (a file path or an https URL,
  a secret never logged; http refused) and `VAUBAAN_RESTORE_SHA256` make its first boot
  restore the copy before opening the store; a refused restore stops the boot and
  writes nothing, and once the store exists the variables only bring a warning.
  `VAUBAAN_RESTORE_MAX_MB` caps the copy (1024 by default). The procedure, new key and
  reseal included: `deploy/railway.md` §9. ADR
  `restore-verifies-before-it-replaces-and-runs-at-first-boot`.
- **Fly.io plugin** (`@vaubaan/plugin-fly` 0.1.0, catalog 1): the apps of one Fly
  organization — machines, images, volumes and snapshots, secrets, IP addresses,
  certificates and logs — through the Machines API, with an organization token checked
  against the organization it names. Presets `read-only`, `operator`, `fleet-upgrade`,
  `provisioner`. Machines only run images pinned by digest under the account's allowed
  prefixes (default `ghcr.io/vaubaan/gateway`); an image change needs a snapshot of
  every mounted volume taken in the last hour; secret values are never read back;
  destroying an app or a volume, writing secrets and running a command inside a machine
  ask first in every preset. Handbook `providers/fly`.
- **Secret values are masked on an approval page.** A plugin names the arguments that
  carry secrets (`secretArguments`); the page shows each value as a short fingerprint
  and keeps the names. ADR `secret-arguments-masked-in-the-approval-view`.
- **An instance on Fly protects its own app**: `fly:$FLY_APP_NAME` is one of its self
  resources, as `railway:$RAILWAY_PROJECT_ID` on Railway, never reachable by a mission.
- **Notion plugin** (`@vaubaan/plugin-notion` 0.1.0): pages, page content, databases and
  comments of the top-level pages and databases shared with an internal connection token
  (`api-key`; personal access tokens refused), every id proven under its root before a
  call reads or writes, writes sent silently; presets `read-only`, `reviewer` and
  `editor` (moving a page to the trash and deleting a block ask first).
- **Import from the hosted product (v4), once per organization.**
  `scripts/export-v4.mjs --org <slug>` reads one organization of the v4 database
  (read-only, through `psql`) and writes a bundle to stdout only; piped into
  `node apps/gateway/import-v4.mjs --owner <email> [--apply]` inside the instance's
  container (`docker compose exec -T`, or `railway ssh … -- vaubaan-entrypoint …`),
  it creates under that person the Cloudflare, Vercel, Stripe and SSH accounts
  (each key checked at the service first; the SSH host's fingerprint given by the
  operator), carries the resources' environment labels when they are `prod`,
  `staging`, `preview` or `dev`, and issues one mission per working v4 key with its
  permissions translated one by one — never widened, v4 denials honoured, a Stripe
  project kept to the mode it used, limits from the plugin's presets — printing each new mission key once on stdout. GitHub, Railway and
  Supabase are connected by hand; a mission waits until its services are there and
  the next run issues it. The default is a dry run; a bundle older than an hour is refused; a second run
  never duplicates (missions are recognised by their v4 token, not their name).
  Every act is the owner's in Activity, marked `imported-from-v4`. Handbook
  `import-from-v4`, ADR `import-from-v4-one-shot-importer`.
  `--carry-unbudgeted <quota>` keeps, instead of dropping, a v4 permission no
  preset gives limits: with that quota per day and **ask me first** on every use.
  `--reissue <v4 token id>` issues a new mission for a v4 key already imported
  (to add permissions, which an issued mission never gains); the earlier mission
  keeps working and the report names it, to revoke once the new key is installed.
  The dry run checks each mission as if the environment labels it would set were
  set (it writes none), so a mission that needs such a label reads "would be
  issued", as `--apply` then issues it.

- **The gateway is the agent's git remote.** With a mission key and git, and
  nothing else, an agent clones, fetches and pushes
  `https://<instance>/git/<owner>/<repo>.git` (GitHub, through the company's App or
  a token connection); the key is the password, read by a credential helper from
  `VAUBAAN_MISSION_TOKEN`. A clone is relayed as a stream (protocol v0, v1, v2) and
  counted once as `github__git_fetch`. A push is decided ref by ref, every ref of
  it, as one call `github__git_push`: which branches and tags, rewrites, deletions
  and CI workflow changes, against the mission's permissions and limits; one
  refused ref refuses the push, and git prints why, with the URL to hand to a
  person. The pack is streamed to GitHub under a temporary ref, never stored or
  read by the gateway; the refs move through GitHub's API once decided. An
  approved push is replayed by pushing the same commits again; the request page
  links GitHub's comparison. Refused, with a sentence: atomic pushes, push options,
  signed pushes, more than 50 refs, a pack over `git.max_pack_mb` (default 200),
  a push GitHub cannot compare in full (300 files or 250 commits per ref), Git LFS.
  What a push brings is reviewed from the nearest branch it was built on, so a new
  branch off a line of work that diverged from the default branch is not refused for
  the size of that divergence.
  New configuration keys `git.max_pack_mb` and `git.request_timeout` (default
  10 minutes). The setup kit has a fourth step (git's configuration and the
  remotes), the mission page a "Git" block (can, asks first, cannot), the GitHub
  reference page and `/agent-bootstrap.md` a "Git" section, and `/mcp/catalog` a
  `git_remote` per repository. GitHub catalog v6 adds `github.git-push`,
  `github.force-push`, `github.branch-delete` and `github.tag-write` (plugin
  3.1.0).

- **Create the company's GitHub App from the gateway.** Settings → Company apps →
  GitHub offers "Create the GitHub App" while none is set: choose the owner (an
  organisation or your own account), the name (`Vaubaan <host>` by default) and the
  permissions it requests — by default what the tools need, with Contents write,
  Administration and Workflows explained as sensitive and each permission saying which
  tools stop without it. GitHub's App manifest flow does the rest: GitHub shows the App
  and asks you to confirm, and the App's id, key and secrets come back stored
  encrypted, never shown — nothing to copy. The page then shows the App (name, owner,
  link, permissions) and "Install it on your repositories". The form to enter an App
  registered by hand stays one click away; an App set in the configuration stays
  read-only. Every gateway has its own App, never a shared one: a shared App's key would
  mint tokens for every customer's installations (ADR
  company-app-created-from-a-manifest).
- **A GitHub call the App has no permission for is refused by name**, before anything
  is sent (`github__create_branch needs the GitHub App permission Contents (contents:
write …)`), instead of GitHub's bare 403. The push token of
  `github__mint_install_token` carries `pull_requests` and `workflows` only when the
  installation holds them.
- **Connect GitHub, Supabase and Railway with a token, beside the company app.**
  When an administrator registered the service's app, people connect through it as
  before, and "Use a token instead" is one click away; when not, the token is the
  way, with a guide read from the plugin: where to create it, the permissions to
  tick and the tools each serves, the expiry to choose, and what a token cannot
  run. GitHub takes a fine-grained personal access token only (a classic `ghp_`
  token is refused); `github__mint_install_token` needs the App and is neither
  listed nor run on a token account. Supabase takes a personal access token (a
  scoped one is recommended) and runs every tool with it. Railway takes a workspace
  token (recommended: one workspace only) or an account token, and runs every
  tool with it, the ten tools of Railway's MCP server included (the token is sent
  to it as a Bearer; checked with a workspace token on 2026-10-14). When that
  server refuses a token Railway's API still accepts, the call fails naming the
  kind of token and the account stays usable; a token refused everywhere makes
  the account "Needs reconnecting". A pasted token is checked at the
  service before it is stored, the account page says who it acts as and when it
  expires, ahead of it, and removing the account says where to delete the token
  (no service offers an endpoint the gateway may use for it). A shared service
  account is fine: Activity says which person and mission made each call. Plugin
  authors: `alternativeCredentials`, `unavailableTools`, and the `label`, `guide`
  and `verify` of an `api-key` spec (ADR
  `token-connections-beside-the-integration-app`). Plugins: github 3.1.0,
  supabase 4.2.0, railway 4.2.0.
- **Several sign-in providers on one instance**, OpenID Connect and GitHub: a
  company directory (Entra ID, Google Workspace, Okta, Keycloak) and people who
  sign in with their own account (personal Google or Microsoft, GitHub), at once.
  Configured as `sign_in.<id>.*` (`VAUBAAN_SIGN_IN_<ID>_<FIELD>`) beside `idp.*`, or
  added, edited, tested and removed on Settings → Sign-in (audited, the secret never
  shown back; a provider of the configuration is read-only there). The sign-in page
  shows one button per provider; each has its callback,
  `<public_url>/auth/callback/<id>`. A sign-in started with one provider is never
  completed by another's response. **Identities never merge by email**: one person
  through two providers is two people, and the People page says so.
- **GitHub sign-in** (an OAuth App, with state and PKCE): the person is GitHub's
  numeric user id, their email the primary address GitHub verified; `read:org` is
  asked only when the admin rule names a team (`github:<org>/<team>`). A GitHub
  Enterprise Server works through its base URL.
- **Invitations**: administrators invite and remove email addresses on Settings →
  People (audited). A sign-in is admitted on a verified address in the provider's
  allowed domains, on the invitation list or in `admin.emails`; a company
  directory without domains admits everyone it signs in, a provider where anyone
  can hold an account never does.
- **Removing a sign-in provider** ends its people's sessions at once and stops
  their sign-in; their missions and connected apps run until an administrator
  deactivates them.
- **Security headers set by the gateway itself** on every response: a
  Content-Security-Policy that admits only the gateway's scripts (a nonce per
  response) and forbids framing, `X-Frame-Options`, `nosniff`, a same-origin
  referrer policy, a permissions policy granting no device, and HSTS.
- **Railway**: `deploy/railway.md`, and an image entrypoint that, started as root
  on a root-owned volume (`RAILWAY_RUN_UID=0`), gives `/data` to the gateway's user
  and runs the server as that user, without capabilities.

- **Change limits.** The creator of a mission raises or lowers, per permission it
  holds, the limit per period and the calls per minute, from the mission page
  ("Change limits", then a confirmation listing each change). It applies from the
  next call, in the current period: what was used stays used, and a limit under it
  stops the permission until the reset. A change is capped exactly as a creation is
  (what you may allow on the account, the service's own ceilings), never adds or
  removes a permission, never touches the period or "ask me first", and is one line
  of the activity with the limits before and after. A connected app cannot do it.
  The limit-reached page now leads there ("change the limit") instead of to a copy of
  the mission. `POST /api/missions/<id>/limits`.
- **Leave a mission.** A teammate leaves a mission from its "···" menu, after typing
  its name; their key stops at once (`holder-removed`) and the mission is no longer
  theirs to see. The creator stops a mission instead. `POST /api/missions/<id>/leave`.
- **Replace key on a machine key is one act.** The old key is retired and the new one
  issued together, so there is no moment without a key or with two.
  `POST /api/missions/<id>/tokens/<tokenId>/replace`.

- **A redesigned interface, and one vocabulary.** A short side navigation: Now, Waiting
  for you (with the count of what waits), Missions, Accounts, Activity, Reference, then
  Settings, with your name and the theme at its foot; it collapses to its icons in a
  narrow window. Administration is part of Settings and keeps the same navigation.
  Every page was rebuilt on one design system and says the same words (see "Words"
  above). A default view shows what you would act on — one primary action, a limit
  drawn only when it is near, colour for an exception only — and the rest is one click
  away behind "Show details" and "why?", which a page remembers.
- **Now, the one home.** What waits for you first, each request with who asks, on which
  mission and the room left; then what is running, one line per mission; then counts
  that lead elsewhere. When nothing waits, one sentence says so. Someone who created no
  mission reads what the product is and the steps to a first account, a first mission
  and the kit; an administrator reads what is left to set up. A yes is never given from
  the home: "Review" leads to the request, where the exact call is shown; "Refuse",
  which runs nothing, is on the row.
- **Light and dark themes.** Light by default; a toggle at the foot of the navigation,
  and Settings, choose among System, Light and Dark. The choice is kept in a cookie
  (`vaubaan_theme`, a display preference and nothing else) so that a page never
  flashes in the other theme while loading.
- **An interface reference at `/design`** (listed in Settings for administrators;
  reachable by its address for anyone signed in): every component of the interface in
  every state, in both themes, with invented data.
- **The interface on a phone.** The navigation is a bar at the bottom of the screen
  with a word under each icon — Now, Waiting, Missions, Accounts, and "More" for
  Activity, Reference and Settings. A table is drawn as rows of labelled lines instead
  of a grid, the actions of a row are always visible (nothing depends on hovering), a
  dialog never exceeds the screen, and no page scrolls sideways.
- **An approval says what the agent wants to do.** A request that waits for your yes
  is headed by what the tool does and the resource the call resolves to — "Merge a
  pull request · acme-org/app" — on Now, in "Waiting for you" and on the mission; the
  permission it needs, its severity and the exact arguments are right below. A plugin
  gives each tool a few words (`toolTitles`, optional: a tool without them is headed
  by its name); `tools/list` is unchanged.
- **One form for dates.** "14 Oct", "14 Oct, 01:48", on 24 hours and in your time zone,
  whatever the language of your browser.
- **A change in the activity is read in words**: the account by its name, each
  permission with its limits, what a value was before. The stored record is one click
  away ("Show the raw record").
- **Signing in lands on Now**, and a form that refused a key comes back with what you
  typed, the field in error marked and its expected shape said again — a key itself is
  never kept: you type it again.

- **The execution door.** `POST /mcp` takes a mission token: `tools/list` shows the tools
  of the providers the mission holds a connection and an accepted risk for; `tools/call`
  checks the mission's state, its resources, that the risks the call touches are among the
  accepted ones, the budget, the rate limit and the gate, calls the provider with a
  credential decrypted for that call only, and writes one audit entry, allowed or refused.
  Stateless Streamable HTTP (`@modelcontextprotocol/server` 2.3), plain JSON unless the
  call asked for progress, rate limited per mission (`mcp.rate_limit_per_minute`, 600).
  `GET /mcp/catalog` returns what the mission can call, its resources with their
  environment labels, what is left of each quota, whose token is presented and who
  created the mission.
- **Eight structured refusals.** `risk-not-accepted`, `budget-exhausted`,
  `approval-required`, `resource-not-in-mission`, `rate-limited`,
  `connection-unavailable`, `mission-inactive` and `wrong-credential-kind` reach the
  client whole: a JSON-RPC error whose `data` carries the code, its fields (claim URL,
  approval URL, allowed resources…) and a hint an agent can act on. The gateway never
  holds a call waiting.
- **Missions.** Whoever owns an account or was given access to one creates a mission on
  one screen: a name; accounts and resources; per account a preset — each says what it
  yields within what you may allow, and why when it would allow nothing — or "Edit the
  permissions one by one", every permission you hold with its limit per period, its
  limit per minute and "ask me first", grouped into reads, writes and writes that cannot
  be undone, with a search box; how often the limits reset and an optional end. A rail
  says, as the form changes, what the mission can do, what asks you first and what it
  cannot. **"Create mission" asks once and lists every permission with its limits**:
  what a mission stores is always that explicit list, never a preset and never "all". A
  mission can start from a copy of another ("Start from a mission…", "Duplicate") or
  from a JSON proposal an agent wrote. Creation refuses anything beyond what its creator
  may allow, and the preview warns when a selected resource has no usable environment
  label. The missions list and the page of a mission say when it was created
  ("created 2 h ago", the exact time on hover), and the page shows its short id (the
  last 8 characters of its id, as the importer's report names it too), so that two
  missions of the same name are told apart and matched with a report or Activity. The creator stops a mission from the bottom of its page too ("Stop this
  mission": what stopping does, then the same typed confirmation as in "···").
- **Keys, teammates and the setup kit.** A mission has one or more keys (`vbn_live_…`,
  stored as a SHA-256 digest), each with one holder. The creator adds colleagues as
  **teammates**; each generates their own key, shown once with the setup kit — the
  creator never sees it — and the creator makes **machine keys** for a CI runner or a
  shared machine. Every key shares the mission's resources, permissions and **one set of
  limits**. A teammate uses the mission as it is and manages only their own key; the
  creator can revoke any key and remove a teammate. **"Replace key" asks first and says
  that the current key stops working at once**; revoking a key, removing a teammate and
  stopping a mission are confirmed by typing a name. The kit holds the environment
  variable (`VAUBAAN_MISSION_TOKEN`), an `.mcp.json` that references it, instructions
  for each refusal and a `curl` check; `/agent-bootstrap.md` documents the same for any
  agent.
- **A token that stops says why.** A token that was rotated or revoked, or whose holder
  was removed from the mission or deactivated, is answered HTTP 401 with
  `error.data.reason` (`token-rotated`, `token-revoked`, `holder-removed`,
  `holder-deactivated`) at the next call, while the mission keeps serving its other
  holders.
- **Budget, sessions and rate limits.** A call touching several risks decrements all
  their counters in one transaction, or is refused whole. Periods roll over on read; a
  one-off mission has a single open-ended period. The credit of an allowed call is not
  refunded when the provider fails. Rate limiting is in memory, for a single process.
- **A limit that was reached, and "Waiting for you".** The URL a `budget-exhausted`
  refusal carries, `<public_url>/r/<id>`, asks for a sign-in and lets only the mission's
  creator through. The creator resets the count, gives back up to what was used, extends
  the mission, or leaves it until the reset; the key does not change and the agent
  replays its call. "Waiting for you" lists what awaits you, the oldest request open
  beside the list; the same requests are on the home and on their mission, where a
  teammate reads whose answer the mission waits for. Unanswered requests expire after
  `requests.expiry` (24 h by default), on a mission without an owner too.
- **"Ask me first".** A call that needs a permission set to "ask me first" (the gate
  `approval`) is refused `approval-required` with the URL of a request. The creator —
  and nobody else, administrators included — reads who asks, the tool, the arguments in
  clear, the permission and what is left of every limit the call counts against, then
  approves that one call, lets the permission run freely until the limits reset, or
  refuses. A yes is given on the page of the request only. An approval is bound to the
  mission, the permission, the tool and the fingerprint of the arguments, is used once
  and expires after `approvals.expiry` (10 minutes by default). The arguments are kept
  encrypted while the request is open and erased when it is answered or expires. The
  creator can switch "ask me first" on a permission of the mission after creation, on an
  expired mission too; switching it back on ends a "run freely until the reset" given
  earlier in the period.
- **Agent labels: who did what, when several agents work on one mission.** An agent may
  label its calls with the `X-Vaubaan-Agent` header or, per call, with `_meta.agent`
  (which wins when both are sent). A label is 1 to 64 characters — letters, digits and
  `. _ - : / @ +`, starting with a letter or a digit; anything else is ignored, the call
  is served without a label and the gateway logs why. A label is attribution, never a
  credential and never a budget. The bootstrap kit tells an orchestrator to hand its MCP
  configuration to its sub-agents as it is.
- **The management door: an agent prepares a mission for a user.** The instance is an
  OAuth authorization server for `/mcp/manage`: an MCP client discovers it (RFC 9728 and
  RFC 8414 metadata), registers, and sends the user to sign in and to a consent screen
  that names the application as a claim, the single scope `mgmt`, what it covers and
  never covers, and where the access goes. Authorization code with PKCE `S256` only;
  opaque access tokens (15 minutes by default) and single-use rotating refresh tokens
  (30 days), stored as digests; a token grant is one transaction. A refresh token or a
  code presented twice revokes the whole delegation — except the refresh token rotated
  last, presented again by the same client within `oauth.refresh_reuse_window_seconds`
  (30 by default). Behind the consent the door offers seven tools
  (`list_my_connections`, `get_catalog`, `list_my_missions`, `preview_policy`,
  `issue_mission`, `rotate_mission_token`, `revoke_mission`), each with an output schema,
  each acting as the delegating user within their current authority. The door cannot
  answer a request, open a gate, extend a budget, touch a connection, a share or a group,
  or call a provider tool, and it rotates the token only of the missions it issued.
  Missions issued this way are marked with the application that issued them.
- **Connected apps and registered apps.** Under Settings → Connected apps a person sees
  the applications they authorized, until when each consent runs, where each sends its
  access and the missions it prepared, and disconnects one after a confirmation.
  `oauth.client_registration.policy` is `open`, `operator-approved` (default) or
  `closed`; under the default a client that can only return to the person's own machine
  needs no approval, any other waits for an administrator under Settings → Registered
  apps, where an app can also be disabled, which disconnects it from everyone. Client ID
  Metadata Documents are supported and off by default.
- **Three credentials that never cross.** A mission token opens `/mcp` only, a delegated
  token `/mcp/manage` only, a browser session the interface only; each is refused with
  `wrong-credential-kind` at the other two, naming the door that accepts it.
- **Sign-in through your identity provider.** Any OpenID Connect provider signs people
  in (discovery, PKCE, state and nonce, configurable `sub` / `email` / `groups` claims,
  optional allowed email domains). A user is the pair (issuer, subject). Groups claimed
  by the identity provider are replaced at every sign-in; local groups are untouched.
  Sessions are server-side, 8 hours at most, behind a `__Host-` cookie, with an origin
  check on every mutation.
- **Bootstrap and administration.** `/admin/bootstrap` accepts the configured bootstrap
  token while no identity provider is set; the first administrator sign-in revokes it.
  Afterwards an administrator is whoever matches the admin rule, recomputed on every
  request. Administration is part of Settings: Setup (a checklist of what the gateway
  still needs), Sign-in, Company apps, People, Teams, Accounts without owner, Telemetry
  and Registered apps.
- **Accounts and resources.** A signed-in person connects an account of a service
  through one generic driver for the four credential kinds (`oauth2`, `app-install`,
  `api-key`, `ssh-key`); a field that takes a key says the shape it expects. An account
  (a connection) is `active`, `expired` ("needs reconnecting"), `revoked`
  ("disconnected") or `unowned` ("needs an owner"); the gateway refreshes OAuth tokens
  itself, so a plugin never sees the client secret. Plugins discover resources at
  connect time and on "Refresh"; the owner renames them, labels their environment and
  hides them, and those edits survive a new discovery. The page of an account says who
  has access and up to what, what it reaches, and which missions use it.
- **Company apps.** Administrators register the app the company holds at each service
  under Settings → Company apps (secrets encrypted in the store) or under
  `providers.<id>` in the mounted configuration, which wins and makes the page read-only
  for that service. A service that also connects with a token (GitHub, Railway,
  Supabase) says that its app is optional and leads to the token way and its guide;
  Setup and the home's checklist no longer count such a service as missing.
- **Access, teams and ownership.** The owner of an account gives access to a person or
  a team ("Give access", a dialog over the account): who, then a checklist of the
  service's permissions. "Select all" ticks today's permissions one by one; what is
  stored is that list, and a permission added to the catalog later is not part of it.
  Several accesses to one account add up, and "Shared with you", on Accounts, lists
  what you were given with the exact permissions. An owner hands an account to a team
  they belong to. When the owning team has nobody left the account "needs an owner"
  (`unowned`): it keeps serving the missions that still have grounds, and an
  administrator names a new owner — their only act on an account. Removing an access,
  handing an account over and disconnecting it are asked first, with how many missions
  would stop.
- **Missions without an owner, for as long as the authority is missing.** A mission
  whose creator may no longer allow its permissions — an access removed or narrowed, an
  account disconnected, a team left, the creator deactivated — refuses every call with
  `mission-inactive` (`orphaned`). The state is computed from what the creator may allow
  each time it is read: when that comes back, the same mission serves again with the
  same keys and counters. A disconnected account never comes back. The mission page
  says why, and Activity shows the acts that stopped and restored it.
- **Administrators can deactivate a person** (Settings → People): no sign-in, sessions
  ended, connected apps cut off, the person's missions refused, their keys on other
  people's missions revoked, their accounts handed back for a new owner — without
  waiting for the identity provider. The act is asked first, with what it stops.
  Reactivating first closes anything a failed deactivation left open.
- **Activity: the audit record, its filters and its retention.** `/activity` lists one
  line per call, allowed or refused, and per change a person made, newest first, with
  filters by period, mission, account, tool, decision, person, key holder, agent label
  and kind of entry. Each line unfolds, at an address of its own, into its detail: the
  key used, the permissions touched and what is left, what the agent was told. A person
  sees the entries of the missions they created or work on and of the accounts they or
  their teams own; an administrator sees every entry; nobody sees arguments, only —
  for who answers for the call — their fingerprint (SHA-256 of the canonical JSON, the
  same value an approval is bound to). Every mutation leaves an entry. Entries older
  than `retention_days` (90 by default) are purged at start and then hourly.
- **The activity of a mission** ("Everything this mission did"). What waits for an
  answer, the calls of the current period per key holder and per agent label (counts
  for information: the limits stay per permission and shared), and the timeline of its
  events, which can be narrowed to one holder or one label; on demand, what each
  permission used and the counters of earlier periods.
- **A reference inside the interface.** "Reference" lists the services of the
  instance; each has a page generated from its plugin: what an account of it is, in
  plain words, then three tabs. **Permissions**: one table, the permissions against the
  presets — a row per permission, grouped into reads, writes and writes that cannot be
  undone, a column per preset, each cell the limit the preset gives and whether it asks
  first; "why?" unfolds the reason, the six words behind the severity, whether the
  permission is held once or per environment and what it covers. **Tools**, as a table.
  **How it is modelled**, as an outline. A service whose model has several parts
  (Supabase: db, storage, auth, functions) gets a filter that narrows every tab at once.
  Every permission shown on a mission, a request, an access or an account links to its
  entry.
- **One way to read a permission.** On every page a permission is what it allows in
  words, its severity as one word, and its id as the protocol spells it, in a monospace
  face; "why?" unfolds the reason and the six words behind the severity (undo, blast
  radius, data, cost, visible to, lasts). Nothing is coloured by its kind any more:
  amber means "needs you", red means "stopped, refused, limit reached". Page help is
  one sentence under the title.
- **Streamed tool results.** A plugin whose provider answers progressively can hand the
  parts of its result to the gateway as they arrive (`ExecuteContext.emitPart`,
  `streamToolResult`, `textParts`); an MCP client that sent a progress token receives
  each part as a progress notification, then the complete result. The decision and the
  budget decrement always come before the first byte. No shipped plugin streams yet.
- **Community telemetry (opt-in).** Off at installation. An administrator enables it
  under Settings → Telemetry, which shows the exact payload first: plugin, plugin
  version, gateway version, tool, outcome (`success`, `upstream-error`,
  `classification-error`, `execution-error`), a fixed-vocabulary error class and the
  call's duration as one of four buckets — never arguments or their hash, resource
  refs, mission or user identifiers, an instance identifier, an address or a
  provider's message. The built-in collector URL (`https://telemetry.vaubaan.com/v1/reports`)
  is still gated as a placeholder: nothing is sent until a release publishes it or
  `telemetry.collector_url` names another collector. The project's collector is
  `deploy/collector/schema.sql` (the store) behind the site's endpoint
  (`apps/website`). `telemetry.level` (`VAUBAAN_TELEMETRY_LEVEL`) chooses what an
  enabled instance sends: `plugin-health`, or `usage-stats` (the default), which adds
  one decision per call (allowed or the refusal code, the risks touched without their
  environment, whether it asked first) and one profile a day (version, where it runs,
  runtime, sign-in kinds, and counts of people, missions, accounts and calls as
  ranges), with an identifier drawn again every day and sent with nothing else.
  A collector of your own now receives `{"plugin_health": [...]}` instead of a JSON
  array.
- **Embedded store and encryption at rest.** SQLite (`better-sqlite3`, `STRICT` tables,
  WAL) with forward-only migrations applied at start (schema version 11) and an
  append-only audit enforced by triggers. The gateway refuses a database newer than the
  image. Credentials are encrypted with XChaCha20-Poly1305 under a key derived per
  connection from the master key; `npm run gen-master-key` generates one.
- **Configuration.** The gateway starts from `VAUBAAN_*` variables and/or a mounted YAML
  file (`VAUBAAN_CONFIG_FILE`, the file wins key by key; `${NAME}` / `${file:/path}`
  secret references, `*_FILE` variables). A missing or invalid key stops the process
  with exit code 78 and a message naming every key and its variable.
- **Docker image and deploy kit.** `deploy/docker/Dockerfile` (Debian slim, non-root,
  `/data` volume, healthcheck, no `.env*` file and no test file in the image),
  `deploy/compose.yaml` with a Caddy TLS proxy that sends the security headers and
  receives none of the gateway's secrets, base images pinned by version and digest, and
  documented examples of the configuration. `GET /healthz` answers; the version and the
  commit are in the footer of every page, the consent screen included; logs are JSON
  lines with token-prefix and secret redaction.
- **Releases.** Pushing a tag `v2.x.y` publishes the image for `linux/amd64` and
  `linux/arm64` to `ghcr.io/vaubaan/gateway` with an SBOM and a signed build-provenance
  attestation, and creates the GitHub release from this file. From a private
  repository — a fork kept private, or this one before it is public — a release is
  `linux/amd64` only and unattested, because GitHub reserves the arm64 runner and
  artifact attestations for public repositories; the run summary and the release notes
  say so, and everything else is the same. What a version number promises —
  configuration keys, refusal codes, the plugin contract, catalog ids — is written in
  `docs/workflow/coding-workflow.md`; pulling and verifying an image in
  `deploy/README.md`.
- **`npm run demo`: the whole interface in your browser, nothing to register.** One
  command starts the real application on `http://localhost:3210` with a demo identity
  provider (a picker of three people, no password), simulated GitHub, Stripe, Cloudflare
  DNS, Resend, Upstash Redis and Vercel, and seeded accounts, accesses, missions in
  every state, requests waiting and activity; it prints a tour, in the interface's
  words, with ready-made `curl` commands. It builds the application on the first start and again only when the
  sources changed. Development only: it refuses a production environment, is not part
  of the image, binds the loopback interface and deletes its data on exit.
- **Plugin SDK and test kit.** `@vaubaan/plugin-sdk`: the `ProviderPlugin` contract and
  `definePlugin()`, the four credential specs, the registry every provider list derives
  from, the optional `envOf` hook, `summary` and `tokenHandouts` for the provider
  reference, `UpstreamHttpError` for a provider failure, and — for what an executor
  declines by itself — `ExecutorRefusal`, `declining()` and `refusalResult()`.
  `undeclaredArgumentDenial()` closes the argument surface of a tool; `identSegment()`
  writes an identifier into a slice, or "any" when the slice grammar cannot carry it;
  `NO_SINGLE_ENV` is what an `envOf` returns when a call names several environments.
  Each plugin ships a `risk-catalog.yaml` with presets and exactly one fallback entry.
  The test kit provides `mockFetch`, `assertPluginWellFormed`, `assertCatalogCoverage`
  (which also checks that every sampled slice reads back as itself), `assertNoWildcard`,
  `assertPresetsValid`, `declaredOnly` and `refusalText`. `plugins/_template` is the
  scaffold and `plugins/README.md` the step-by-step guide.
- **Provider plugins.**
  - **GitHub** `3.0.0` — a company GitHub App; a per-call installation token scoped to
    the repository; one resource per repository. Presets `read-only`, `developer`,
    `release-manager`.
  - **Vercel** `3.0.0` — access token and team id; one resource per project; the
    environment is read from the call. Presets `read-only`, `developer`, `operator`.
  - **Supabase** `4.0.0` — OAuth against the Management API; resources from the
    account's projects; env-scoped write risks; `execute_sql` on the read-only endpoint.
    Presets `read-only-analyst`, `staging-developer`, `migration-operator`.
  - **Railway** `4.0.0` — OAuth with PKCE; one resource per project with its
    environments and services. Presets `read-only`, `developer`, `operator`.
  - **Cloudflare DNS** `3.0.0` — a zone-scoped API token; one resource per zone; record
    writes split into ordinary, critical (apex, wildcard, MX, NS) and deletion. Presets
    `read-only`, `dns-operator`, `zone-admin`.
  - **SSH** `2.0.0` — an ed25519 pair generated by the instance and a pinned host key;
    `ssh__exec` classified by a shell lexer; a line it cannot see through is never a
    read. Presets `read-only`, `developer`, `operator`.
  - **Upstash Redis** `3.0.0` — account email and Management API key; one resource per
    database; every Redis command in exactly one class. Presets `read-only`,
    `developer`, `operator`.
  - **Stripe** `0.4.0` — optional test and live keys, one resource per mode, every risk
    scoped on the mode. Presets `read-only`, `test-mode-developer`, `finance-operator`.
  - **Resend** `0.3.0` — one resource per sending domain and per segment; sends are
    rooted at the `from` domain and classified by recipient zone. Presets `read-only`,
    `developer`, `marketing-operator`, `domain-admin`.
  - **Gmail** `0.3.0`, experimental — classifier only: no tool is exposed.
- **Context7 plugin** (`@vaubaan/plugin-context7` 0.1.0): agents look up library
  documentation through the gateway. The official Context7 MCP server is rewrapped
  (`resolve-library-id`, `query-docs`, frozen from its `tools/list`); a Context7 API
  key is the account, checked at Context7 before it is stored, and one resource, the
  library index it can query. One permission, `context7.query-docs` (the agent's
  question is sent to Context7), preset `read-only`. No environment. Arguments the
  tools do not declare are refused, the upstream server's aliases included.
- **Miro plugin** (`@vaubaan/plugin-miro` 0.1.0): boards, items, frames, connectors and
  tags; the non-expiring access token of a Miro app (`api-key`); one resource per board,
  no environment; bulk creation of up to 20 items as its own permission; presets
  `read-only`, `scribe` and `facilitator` (every deletion asks first).
- **Project files.** `LICENSE`, `CONTRIBUTING.md` (from a fresh clone to a pull
  request), `CODE_OF_CONDUCT.md`, `SECURITY.md` (private reporting, scope, trust model),
  four issue forms and a pull request template; `docs/handbook/threat-model.md` lists
  the actors, the controls and the test behind each; `docs/handbook/known-limitations.md`
  lists what has not been done.

### Changed

- **A permission granted on the GitHub App is seen at the next call or push**, not
  when the cached token expires (up to 50 minutes). A cached installation token that
  lacks what a call or a push needs is minted afresh once before anything is declined;
  a call or a ref move GitHub refuses for a missing permission ("Resource not
  accessible by integration", "… without `workflows` permission") is tried once more
  with a token minted afresh, then refused by the permission's name.
- **A git push that changes `.github/workflows/` is refused before its pack leaves**
  when the installation's token lacks Workflows: `github__git_push needs the GitHub App
permission Workflows …`, with nothing sent to GitHub (it used to be stored at GitHub
  first and refused there). The mission is asked first: a mission without
  `github.workflow-write-via-file` is refused for that permission, whatever the
  installation holds. The plugin SDK's git remote gains an optional `admitPush`, asked
  after the mission's decision and before the store (amendment of 2026-10-18 to ADR
  `git-push-inspected-before-it-leaves`); the review no longer reads the token.

- **GitHub plugin** (`@vaubaan/plugin-github` 3.2.0, catalog v7): `github.feature-branch-write`
  also covers `feat/*` branches (the Conventional Commits prefix), for branch, file and
  bulk writes and for `git push`; such a write fell to `github.uncategorized-write` and
  was refused on a mission without the fallback. The git remote's description of the
  permission now reads its branch list from the catalog.
- **`/healthz` reports the commit that was built, or `unknown`.** The Docker build no
  longer takes a `GIT_COMMIT_SHA` argument: `git archive` writes the commit it archives
  into `apps/gateway/build-commit.txt`, and the build reads it from there (a checkout:
  its own HEAD). A `GIT_COMMIT_SHA` variable on a Railway service is now ignored —
  delete it. ADR `deployed-commit-stamped-by-git-archive`.
- **Fly refusals and Activity name the account's organization**
  (`fly.org[vaubaan].app.W`, was `fly.org[*]` in a mission with no app). A plugin's
  classifier now receives the non-secret fields of the account's form; the permissions
  a call touches do not change. ADR `classify-sees-the-connection-public-fields`.
- **The Docker build no longer takes a `NODE_IMAGE` argument**: the base image is
  written, version and digest, on the first `FROM` line, so that Dependabot can propose
  its refresh. To build on another base, edit that line.
- **Licence.** Changed from proprietary to **Apache-2.0**. The last release of the
  earlier hosted product is tag `v4-final`.
- **One instance per company, on your network (breaking).** The gateway is a single
  process with an embedded store, behind your identity provider and your own provider
  apps. There is no hosted service, no organization or project tenant, and no data is
  carried over from the hosted product.
- **`/mcp` accepts mission tokens only (breaking).** The door re-reads the token, the
  mission and the creator's authority on every call. It answers no CORS and refuses a
  browser `Origin` other than the instance's own.
- **A budget and a gate per accepted risk.** A token of the hosted product carried a
  list of accepted risks; a mission stores each accepted risk with a quota, a rate limit
  and a gate. The fallback risk `<provider>.uncategorized-write` is touched only when no
  other catalog entry matches a write; in an audit log it means a catalog entry is
  missing.
- **Scope caps are not enforced in 2.0.** The execution door has no cap stage, so a
  shipped catalog declares only the limit the gateway enforces, the rate ceiling
  (`infra_limits.calls_per_minute_max`). A mission bounds a risk with its quota, rate
  limit and gate (ADR `scope-caps-not-enforced-in-v5-0`).
- **Only a 401 from a provider counts as a rejected credential.** The gateway then
  refreshes and retries once; a rejected refresh turns the connection `expired` and the
  agent reads `connection-unavailable`. A 403 is a failed call and leaves the connection
  alone. A revoked connection orphans its missions (`mission-inactive`).
- **Plugins throw provider failures and return their own refusals.** A provider failure
  is thrown with its HTTP status, so the audit summary and the telemetry class read
  `upstream-error` / `http_<status>`; what an executor declines by itself is an error
  result carrying a sentence the agent can act on.
- **Catalog versions.** `catalog_version` is 4 for GitHub, Stripe and Upstash Redis, 3
  for Supabase, Railway, Resend, SSH and Gmail, 2 for Vercel and Cloudflare DNS. Resend's
  `read-audiences` / `audience-write` are deprecated in favour of `read-segments` /
  `segment-write`; Supabase's `row-write-one` is deprecated with no successor. A
  deprecated id stays resolvable in the missions and shares that name it.
- **For contributors and plugin authors.** The application is `apps/gateway`, the
  libraries are under `packages/`, each provider is `plugins/<provider>`
  (`@vaubaan/plugin-<provider>`). Next.js 16 with React 19 and zod 4. The documentation
  is in English and describes what the code does: specification, decisions, one handbook
  per subsystem and per provider, test plans, workflow; documents of the hosted product
  are kept under `legacy/` folders. `npm run test:e2e` builds the application and drives
  the standalone server the image runs, with a simulated identity provider and a mocked
  provider; CI installs with `npm ci` and pins every action by commit.

- **The image carries `LICENSE` and `NOTICE`** at `/app`, as a redistribution
  under Apache-2.0 should.

### Removed

- **The hosted application (breaking).** The organization / project / token pages, the
  marketing site, `/api/v1/**`, `/api/integrations/**`, the Supabase-backed gateway and
  the dependencies only they used.
- **Hosted infrastructure.** Supabase migrations and configuration, `vercel.json`, and
  the scripts that only served them.
- **Earlier plugin surface.** The GitHub personal-access-token path, the `venv` tools of
  Supabase and Vercel, the Cloudflare Global API Key (refused), and the annotated-script
  module of the SSH plugin: `ssh__exec` and its classifier are its only surface.
- **The Redis cache client.** The gateway has one bounded, in-process cache; nothing
  depends on an external cache.

### Security

- **A git push that changes CI workflows is decided before anything reaches GitHub.**
  Found on the dogfood instance on 2026-10-16: a mission holding `github.git-push` and
  `github.feature-branch-write` but not `github.workflow-write-via-file` pushed changes to
  `.github/workflows/` through the git remote; the gateway stored the pack at GitHub
  before its review saw the workflow files, and only GitHub's own `workflows` permission
  check refused it. The gateway now reads the pack first, hashes its objects, and compares
  the `.github/workflows` entries of each pushed tip with the ref's current tip (for a new
  branch or tag: the default branch, or a current branch head the push builds on): any
  change — added, modified, deleted, renamed, mode changed, reverted to an older tree —
  needs `github.workflow-write-via-file`, and a mission without it is refused by the
  permission's name with nothing sent. What cannot be read (a garbled or thin pack, an
  object GitHub does not hold, GitHub's API failing, a limit) counts as a change. The
  door now asks git for self-contained packs (`no-thin`), and a push is read into memory
  up to `git.max_pack_mb` before it is sent. ADR `git-push-inspected-before-it-leaves`.
- **A branch built on a large merge already at GitHub is no longer refused by the git
  remote.** Found on the dogfood on 2026-10-16: a branch cut from `main` after `v5` was
  merged into it was refused with "commit 681415ed changes 300 or more files and cannot be
  reviewed" — the review compared it with old work branches rather than with `main`. The
  default branch is now always a candidate base, and a commit GitHub lists 300 files of
  (a large merge, also when merging a moved branch into a work branch) is read by its trees:
  it needs no permission for CI when its workflows equal one of its parents'. ADR
  `gateway-as-git-remote`, amendment of D4 ter.
- **A backup command ships in the image**: `node apps/gateway/backup.mjs` makes a
  consistent, integrity-checked copy of the store on the data volume, read-only, and
  names the master-key versions the copy needs. Take one before a key rotation.
- **Rotating the master key now re-seals what is stored.** `node apps/gateway/reseal.mjs`
  (dry run by default, `--apply` to write) seals every stored credential, configuration
  secret and pending approval argument again under the current key, safely beside the
  running gateway; once it reports every blob under the new version, remove
  `VAUBAAN_MASTER_KEY_PREVIOUS`. Operators: after any suspicion that the key was seen,
  follow `deploy/railway.md` §8.
- **Secrets leave the process environment once loaded.** The master keys, client secrets,
  private keys, the bootstrap token and their `_FILE` paths are deleted from `process.env`
  after the configuration is read; a child process inherits none.
- **A provider's error text is never logged, stored or shown.** Connect failures, discovery
  state, its audit entry and the logs keep the provider's HTTP status in the gateway's own
  words; unexpected errors are logged as class and stack frames; Next's own error printing
  goes through the redactor with messages withheld. The calling agent still gets the
  provider's message on a tool call.
- **`.railwayignore`** keeps env files, keys, `.mcp.json`, the mounted YAML and the agent
  directories out of a `railway up` upload; `.dockerignore` gains the key patterns.
- **The sign-in start, the callbacks and the bootstrap endpoint are rate-limited**, per
  client address when it is known and instance-wide always; 50 wrong bootstrap tokens
  revoke the token.
- **Trusted-edge mode**: `VAUBAAN_CLIENT_IP_HEADER=x-real-ip` reads the client address from
  a header the edge overwrites (Railway). Off by default; verify it first
  (`deploy/railway.md` §2).
- **Pending OAuth registrations are capped (50) and expire after a day**; CORS preflights
  answer a fixed list of headers.
- **An OIDC provider can require a verified email**: `claims.email_verified` (Entra ID:
  `xms_edov`) and `require_verified_email: true`. On Entra ID, make the admin rule a group
  by object id.
- **Sessions end after an hour without use**, and "Sign out everywhere" ends every session
  of a person (Settings for oneself, People for an administrator).
- **Vercel project reads return no env value and no deploy-hook URL**; Railway's agent is
  unavailable on an account that can see the project hosting the gateway; a self resource
  of an unknown provider stops the boot; Upstash database reads hide credentials at the
  source.
- **No read returns a secret value under a permission that is not a secret read**
  (security review 2026-10-15, C1). Supabase `list_function_secrets` returned every
  edge-function secret value — the project's service-role key and database URL among
  them — and `get_auth_config` the OAuth client secrets, SMTP password and hook
  secrets, both under `supabase.read-data`, which every preset carries. Their answers
  now keep an allow-list of non-secret fields; every other value reads
  `[redacted by Vaubaan]`, a field the provider adds later included. The same rule
  covers Vercel `list_env_vars` without `decrypt` (`plain` variables came back in
  clear) and Upstash database answers (any credential-like field). Operators: an
  agent that read those values no longer can; nothing to configure.
- **The instance's own hosting is never reachable by a mission** (security review
  2026-10-15, H1). On Railway the gateway reads `RAILWAY_PROJECT_ID` and refuses its
  own project to every mission: not offered at creation (`resource-self`), refused at
  call time even if an older mission selected it, tagged on the account page. Other
  hosts list theirs in `self_resources` / `VAUBAAN_SELF_RESOURCES`
  (`<provider>:<ref>`). ADR
  [self-resources-never-reachable-by-a-mission](docs/decisions/self-resources-never-reachable-by-a-mission.md).
- **Next.js 16.4.1** (security review 2026-10-15, M1): the advisories published on
  2026-10-14 against 16.4.0 (image optimizer with SVG, `use cache`, Server Actions)
  had no open path here, and the image optimizer is now off
  (`images.unoptimized`): no page uses it, so `/_next/image` is no longer served.
  Operators: redeploy.
- **Every change and every release passes supply-chain checks.** A secret scan of the
  whole history on every push, static analysis (Semgrep: pinned community security rules
  and rules of this codebase), a vulnerability scan of the image that fails on a known
  HIGH or CRITICAL with a fix — also on each architecture of a release before it is
  pushed —, registry signatures of the installed packages, a lockfile that downloads
  only from the npm registry with an integrity hash, and weekly dependency updates that
  wait several days before adopting a version. Every tool is pinned by checksum or
  digest. Operators: nothing to do.
- **The image ships no package manager.** `npm`, `npx`, `corepack` and `yarn` are removed
  from the runner stage: the gateway never runs them, and their dependencies carried
  known vulnerabilities.
- **A release verifies its own attestation before it is published**, the way an operator
  does; `deploy/README.md` documents the identity to check (`gh attestation verify` or
  `cosign`) and how to run the verified digest.
- **The configuration loader cannot be crashed by its file.** A YAML alias used inside
  its own anchor, a `__proto__` key and a duration too long to count in seconds are now
  named issues (exit 78), not a crash at boot.
- **A glob can no longer stall the instance.** SSH: a path glob in an agent's command
  line (`cat ~/.ssh/****…*z`) was matched as a regular expression whose backtracking
  grew exponentially with the stars — two dozen stars held the single process for
  close to a minute, and every other call with it. Slice policies: a bracket glob such
  as `branch[a*a*a*…]` did the same against a long branch name, and a policy can be
  written through the management door. Both now use a linear wildcard matcher with the
  same reading (found by the new Semgrep check).
- **Creating a company app from the page is bound to the administrator's session.**
  Its `state` is random, single use, bound to the web session, and expires after 15
  minutes; the code GitHub returns is exchanged once, server to server, only while no
  app is set and the configuration does not set it. The audit records who created which
  App and the permissions it requested — never a secret.
- **What is executed is what was classified.** Every plugin validates each identifier
  with one grammar used by its classifier and its executor, and refuses what does not
  fit instead of escaping it (a path with `..`, a tag written `refs/tags/…`, a recipient
  list inside one address string). The plugins that forward arguments to the provider —
  Cloudflare DNS, Vercel, Railway, Supabase — refuse an argument the tool does not
  declare, in the classifier and again in the executor. An identifier the slice grammar
  cannot carry is classified as "every instance", never dropped.
- **Plugin classifiers fail closed.** What a classifier cannot place is refused or costs
  the stronger risk. SSH: a line with substitutions, here-documents, inline interpreters
  or unknown wrappers needs every class. Supabase: on prod a migration is limited to
  plain DDL and RLS; unreadable SQL needs every write class; what follows a `--` comment
  ended by a carriage return is read; a column type change is a bulk row write. Railway:
  an `environmentId` and a `serviceId` must belong to the mission's project. Vercel:
  thread tools are refused, a deploy is always prod and takes no `target`, deployment
  tools run only on the mission's project, a foreign `teamId` is refused. GitHub: a
  merge is refused when the pull request's real base is not the declared one. Cloudflare
  DNS: a deletion that does not prove the record ordinary needs `critical-record-write`.
  Resend: envelope headers are refused. Stripe: `cancel_at*` and `auto_advance` need the
  stronger risk, and `read-only` does not cover invoices, charges or payment intents.
  Upstash Redis: every deleting command needs `delete-data`, unknown commands are
  arbitrary execution, and the database token is posted to `https://<name>.upstash.io`
  only. Gmail: unbounded queries and unparseable recipients fail closed, and a
  `no-reply@` sender is "automated" only on a domain the owner listed.
- **The environment of a call is never resolved in the caller's favour.** A call
  touching an env-scoped risk on a resource whose environment the risk is not acceptable
  in — an unlabelled resource, a free-text label, prod for a staging-only risk — is
  refused with `risk-not-accepted`. A call that names several environments, or resources
  of different environments, resolves to none, and an identifier containing `*` is
  refused instead of being read as a pattern. Owners label resources on the account's
  page for env-scoped operations to run.
- **Every refused call is audited, including the one a failing stage refuses.** When the
  resource, risk or budget stage throws (a classifier bug, a store error) the call is
  refused, nothing is counted or sent, and the audit entry names the stage and the error
  class — never the error text, which may quote arguments; the detail is in the instance
  log at `error`. The audit copy of any refusal reason holds no argument value, and a
  provider's error text goes to the calling agent only.
- **A user is the pair (issuer, subject).** A subject reused by another identity
  provider is another person: pointing the instance at a different provider cannot hand
  an existing account, with its connections and missions, to whoever carries the same
  subject there.
- **A sign-in whose groups could not be read is refused** (`groups-unavailable`) instead
  of removing the user from every group. So is a sign-in whose groups the provider moved
  out of the token (Entra ID above its group limit, `groups-overage`) and one whose
  email is marked unverified.
- **A token is issued only to somebody who is on the mission at that instant.** The
  insert re-checks the mission and the holder in its own transaction: a removal, a
  deactivation or a revocation that lands while the token is being generated leaves no
  working token. A member added again starts with no token.
- **A request is decided on the mission as stored at that instant**, and an operator
  reassigns only a connection that is ownerless at the write: both checks are in the
  transaction that writes.
- **An approval is bound to the tool it was read for**: the same arguments sent to
  another tool touching the same risk ask again. A call whose arguments are not JSON
  values (`1e999`) is rejected before any stage, because the approver would have read
  something else.
- **A GitHub App must request user authorization.** Enable "Request user authorization
  (OAuth) during installation", register the gateway callback as the App's callback URL,
  generate a client secret, and add `client_id` / `client_secret` to the provider app.
  The gateway connects an installation only when the person installing can reach it;
  without these settings GitHub is reported `incomplete` and cannot be connected. A
  plugin of the `app-install` kind without such a verification is refused unless an
  operator accepts unverified installations for it (off by default, audited).
- **The admin rule counts groups claimed by the identity provider only.** A local group
  never makes its members operators, and cannot take the name of the admin rule's group.
- **Every page authenticates itself.** Each page and route checks the session instead of
  relying on a layout, every mutating handler passes one origin, session and role guard,
  and a session opened with a revoked bootstrap token is nobody. Return addresses of the
  sign-in and connect flows cannot leave the instance.
- **Sessions and tokens at rest.** The session cookie is `__Host-vbn_session`, which a
  sibling subdomain cannot plant; session rows are keyed by the SHA-256 of the session
  id and mission tokens by a SHA-256 digest, so a copy of the database holds no usable
  credential.
- **The management door checks the client on every request.** A delegated token stops
  working as soon as its client is disabled or no longer approved under the registration
  policy. Token-endpoint limits are spent only by a caller that proved something:
  knowing a `client_id` is not enough to exhaust a client's budget. Client ID Metadata
  Documents are never fetched from private, loopback, link-local or site-local
  addresses.
- **Wrong secrets on a token's prefix never hold its agent.** A mission token is stored
  as a SHA-256 digest: a wrong secret on `/mcp` is answered 401 at once, nothing is
  throttled and nothing about a verification is remembered, so a rotation or a
  revocation is seen by the next call. The one exception is a token issued by an earlier
  build and not used since (see the upgrade notes): its check is throttled per prefix
  and client address. Behind a proxy, set `trusted_proxies`, or every caller shares one
  address for the address-keyed limits; the instance warns at start when it is empty.
- **No telemetry reaches the placeholder collector, whatever is appended to its URL**,
  and a call its caller abandoned is not reported at all.
- **The image and the pipeline.** The image holds what the server needs and nothing
  else: no test file, fixture or simulated identity provider, and a test and the
  container smoke fail if one returns. Base images are pinned by digest and the build
  pulls no unpinned frontend. CI and releases are gated by a dependency audit with a
  reviewed allowlist: every advisory above `low` fails unless allowlisted for that
  package with a review date, and an audit that printed nothing is a broken gate, not a
  pass.

[Unreleased]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.56...HEAD
[2.0.0-alpha.56]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.55...v2.0.0-alpha.56
[2.0.0-alpha.55]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.54...v2.0.0-alpha.55
[2.0.0-alpha.54]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.53...v2.0.0-alpha.54
[2.0.0-alpha.53]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.52...v2.0.0-alpha.53
[2.0.0-alpha.52]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.51...v2.0.0-alpha.52
[2.0.0-alpha.51]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.50...v2.0.0-alpha.51
[2.0.0-alpha.50]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.49...v2.0.0-alpha.50
[2.0.0-alpha.49]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.48...v2.0.0-alpha.49
[2.0.0-alpha.48]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.47...v2.0.0-alpha.48
[2.0.0-alpha.47]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.46...v2.0.0-alpha.47
[2.0.0-alpha.46]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.45...v2.0.0-alpha.46
[2.0.0-alpha.45]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.44...v2.0.0-alpha.45
[2.0.0-alpha.44]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.43...v2.0.0-alpha.44
[2.0.0-alpha.43]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.42...v2.0.0-alpha.43
[2.0.0-alpha.42]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.41...v2.0.0-alpha.42
[2.0.0-alpha.41]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.40...v2.0.0-alpha.41
[2.0.0-alpha.40]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.39...v2.0.0-alpha.40
[2.0.0-alpha.39]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.38...v2.0.0-alpha.39
[2.0.0-alpha.38]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.37...v2.0.0-alpha.38
[2.0.0-alpha.37]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.36...v2.0.0-alpha.37
[2.0.0-alpha.36]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.35...v2.0.0-alpha.36
[2.0.0-alpha.35]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.34...v2.0.0-alpha.35
[2.0.0-alpha.34]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.33...v2.0.0-alpha.34
[2.0.0-alpha.33]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.32...v2.0.0-alpha.33
[2.0.0-alpha.32]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.31...v2.0.0-alpha.32
[2.0.0-alpha.31]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.30...v2.0.0-alpha.31
[2.0.0-alpha.30]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.29...v2.0.0-alpha.30
[2.0.0-alpha.29]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.28...v2.0.0-alpha.29
[2.0.0-alpha.28]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.27...v2.0.0-alpha.28
[2.0.0-alpha.27]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.26...v2.0.0-alpha.27
[2.0.0-alpha.26]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.25...v2.0.0-alpha.26
[2.0.0-alpha.25]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.24...v2.0.0-alpha.25
[2.0.0-alpha.24]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.23...v2.0.0-alpha.24
[2.0.0-alpha.23]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.22...v2.0.0-alpha.23
[2.0.0-alpha.22]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.21...v2.0.0-alpha.22
[2.0.0-alpha.21]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.20...v2.0.0-alpha.21
[2.0.0-alpha.20]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.19...v2.0.0-alpha.20
[2.0.0-alpha.19]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.18...v2.0.0-alpha.19
[2.0.0-alpha.18]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.17...v2.0.0-alpha.18
[2.0.0-alpha.17]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.16...v2.0.0-alpha.17
[2.0.0-alpha.16]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.15...v2.0.0-alpha.16
[2.0.0-alpha.15]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.14...v2.0.0-alpha.15
[2.0.0-alpha.14]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.13...v2.0.0-alpha.14
[2.0.0-alpha.13]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.12...v2.0.0-alpha.13
[2.0.0-alpha.12]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.11...v2.0.0-alpha.12
[2.0.0-alpha.11]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.10...v2.0.0-alpha.11
[2.0.0-alpha.10]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.9...v2.0.0-alpha.10
[2.0.0-alpha.9]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.8...v2.0.0-alpha.9
[2.0.0-alpha.8]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.7...v2.0.0-alpha.8
[2.0.0-alpha.7]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.6...v2.0.0-alpha.7
[2.0.0-alpha.6]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.5...v2.0.0-alpha.6
[2.0.0-alpha.5]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.4...v2.0.0-alpha.5
[2.0.0-alpha.4]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.3...v2.0.0-alpha.4
[2.0.0-alpha.3]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.2...v2.0.0-alpha.3
[2.0.0-alpha.2]: https://github.com/vaubaan/gateway/compare/v2.0.0-alpha.1...v2.0.0-alpha.2
[2.0.0-alpha.1]: https://github.com/vaubaan/gateway/compare/v4-final...v2.0.0-alpha.1
