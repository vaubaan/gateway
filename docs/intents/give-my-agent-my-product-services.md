---
title: Give my agent my product's services
status: proposed
actors: [developer, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-21
---

# Give my agent my product's services

As a developer, I want my agent to reach the services my product runs on (its analytics, its
video, its email) through a mission, so that it can read and change them under the limits I set
instead of holding my keys.

## Let my agent work on my PostHog analytics

Spec: [posthog](../spec/posthog.md).

### Connect a PostHog account with a personal API key

status: implemented
creates: account, resource
relieves: a-token-that-can-do-anything
anchors: plugins/posthog/src/credential.ts, plugins/posthog/src/execute.ts, plugins/posthog/tests/unit/credential.test.ts, plugins/posthog/tests/unit/plugin.test.ts
spec: ../spec/posthog.md#3-account-and-resources

### Read dashboards, insights, flags, experiments and errors of a mission's project

status: implemented
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/posthog/src/parts.ts, plugins/posthog/src/actions.yaml, plugins/posthog/tests/unit/plugin.test.ts
spec: ../spec/posthog.md#5-risk-catalog

### Query a project's events in SQL under a permission of its own

status: implemented
requires: mission, resource
creates: event
anchors: plugins/posthog/src/tools.ts, plugins/posthog/src/parts.ts, plugins/posthog/src/actions.yaml, plugins/posthog/tests/unit/plugin.test.ts
spec: ../spec/posthog.md#5-risk-catalog

### Save insights, dashboards and annotations

status: implemented
requires: mission, resource
creates: event
anchors: plugins/posthog/src/call.ts, plugins/posthog/src/parts.ts, plugins/posthog/src/execute.ts, plugins/posthog/tests/unit/plugin.test.ts
spec: ../spec/posthog.md#5-risk-catalog

### Change or delete a feature flag

status: implemented
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
anchors: plugins/posthog/src/parts.ts, plugins/posthog/src/actions.yaml, plugins/posthog/tests/unit/plugin.test.ts
spec: ../spec/posthog.md#5-risk-catalog

## Let my agent work on my Mux videos

Spec: [mux](../spec/mux.md).

### Connect a Mux environment with an access token

status: implemented
creates: account, resource
relieves: a-token-that-can-do-anything
anchors: plugins/mux/src/credential.ts, plugins/mux/src/execute.ts, plugins/mux/tests/unit/credential.test.ts, plugins/mux/tests/unit/plugin.test.ts
spec: ../spec/mux.md#3-account-and-resources

### Read the videos and live streams of an environment

status: implemented
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/mux/src/parts.ts, plugins/mux/src/execute.ts, plugins/mux/src/actions.yaml, plugins/mux/tests/unit/plugin.test.ts
spec: ../spec/mux.md#4-secrets

### Import, publish or delete a video

status: implemented
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
anchors: plugins/mux/src/parts.ts, plugins/mux/src/actions.yaml, plugins/mux/tests/unit/plugin.test.ts
spec: ../spec/mux.md#5-risk-catalog

### Send a video to Mux without an upload URL reaching the agent

status: implemented
requires: mission, resource
relieves: a-token-that-can-do-anything
anchors: plugins/mux/src/identity.ts, plugins/mux/src/demo.ts, plugins/mux/tests/unit/plugin.test.ts
spec: ../spec/mux.md#4-secrets
acceptance:

- No Mux tool hands the agent an upload URL signed by Mux: `create_direct_upload` and `get_direct_upload` (whose answer carries the same URL) are not offered, each with the §2.4 reason written in the plugin's code
- An agent that sends a video to Mux calls `create_asset` with a public `https` URL (a bucket's read link, for example)
- The Mux handbook says why the tools left and what to use instead; the plugin's next version, its CHANGELOG line and its use cases follow, with the default limits unchanged

### Run a live stream

status: implemented
requires: mission, resource
creates: event
anchors: plugins/mux/src/call.ts, plugins/mux/src/parts.ts, plugins/mux/src/execute.ts, plugins/mux/tests/unit/plugin.test.ts
spec: ../spec/mux.md#5-risk-catalog

## Let my agent send my Brevo emails

Spec: [brevo](../spec/brevo.md).

### Connect a Brevo account with an API key

status: implemented
creates: account, resource
relieves: a-token-that-can-do-anything
anchors: plugins/brevo/src/credential.ts, plugins/brevo/src/execute.ts, plugins/brevo/tests/unit/credential.test.ts, plugins/brevo/tests/unit/plugin.test.ts
spec: ../spec/brevo.md#3-account-and-resources

### Send a transactional email by who it goes to

status: implemented
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
anchors: plugins/brevo/src/zones.ts, plugins/brevo/src/parts.ts, plugins/brevo/src/actions.yaml, plugins/brevo/tests/unit/plugin.test.ts
spec: ../spec/brevo.md#4-identity-zoning

### Draft and send a campaign to a list

status: implemented
requires: mission, resource
creates: event
anchors: plugins/brevo/src/parts.ts, plugins/brevo/src/execute.ts, plugins/brevo/tests/unit/plugin.test.ts
spec: ../spec/brevo.md#5-risk-catalog

### Manage the contacts of a list

status: implemented
requires: mission, resource
creates: event
anchors: plugins/brevo/src/parts.ts, plugins/brevo/src/execute.ts, plugins/brevo/tests/unit/plugin.test.ts
spec: ../spec/brevo.md#5-risk-catalog

### Write the transactional templates of a mission's sending domains

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/brevo/src/tools.ts, plugins/brevo/src/call.ts, plugins/brevo/src/execute.ts, plugins/brevo/src/actions.yaml, plugins/brevo/tests/unit/plugin.test.ts
spec: ../spec/brevo.md#5-risk-catalog
acceptance:

- `brevo__list_templates` answers only the templates whose sender is on a mission domain; `brevo__get_template` and `brevo__update_template` read the template first and decline one whose sender is on another domain.
- Reading touches `brevo.read-templates`; creating or updating touches `brevo.template-write` on the sender's domain, and a new sender off the mission's domains is refused.
- No tool sends a template: `send_email` still takes no template id.

## Let my agent change my Stripe catalog and webhooks, in test and live

Spec: [gateway-risk-model](../spec/gateway-risk-model.md) §7; handbook
[stripe](../handbook/services/stripe.md).

### Set a price's tax behavior and lookup key

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/stripe/src/tools.ts, plugins/stripe/src/parts.ts, plugins/stripe/src/execute.ts, plugins/stripe/src/actions.yaml, plugins/stripe/tests/unit/refusals.test.ts, plugins/stripe/tests/unit/execute.test.ts, plugins/stripe/tests/unit/policy.test.ts
spec: ../spec/gateway-risk-model.md#4-the-actions
acceptance:

- `stripe__create_price` accepts `tax_behavior` (inclusive, exclusive, unspecified), `lookup_key` and `transfer_lookup_key`; any other value of `tax_behavior` is refused.
- It is decided on the mode it names, as `stripe.catalog-write`, with or without `transfer_lookup_key`.

### Read and change coupons and promotion codes

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/stripe/src/tools.ts, plugins/stripe/src/parts.ts, plugins/stripe/src/execute.ts, plugins/stripe/src/actions.yaml, plugins/stripe/tests/unit/refusals.test.ts, plugins/stripe/tests/unit/execute.test.ts, plugins/stripe/tests/unit/policy.test.ts
spec: ../spec/gateway-risk-model.md#4-the-actions
acceptance:

- `stripe__list_coupons`, `stripe__retrieve_coupon` and `stripe__list_promotion_codes` are decided on the mode they name, as `stripe.read-catalog`.
- `stripe__update_coupon` (name, metadata) and `stripe__update_promotion_code` (active, metadata) are decided on the mode they name, as `stripe.catalog-write`; on the live mode they wait for a yes wherever the rights of the live mode's label ask one.

### Create a coupon limited to products, a date or a number of uses

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/stripe/src/tools.ts, plugins/stripe/src/read-tools.ts, plugins/stripe/src/parts.ts, plugins/stripe/src/execute.ts, plugins/stripe/tests/unit/refusals.test.ts, plugins/stripe/tests/unit/execute.test.ts, plugins/stripe/tests/unit/policy.test.ts
spec: ../spec/gateway-risk-model.md#4-the-actions
acceptance:

- `stripe__create_coupon` accepts `applies_to` (`{ products: [prod_…] }`), `redeem_by` (a Unix timestamp), `max_redemptions` and `duration_in_months` (with `duration: repeating`), sent to Stripe as they are; it is still decided on the mode it names, as `stripe.catalog-write`, and naming products adds no part.
- An `applies_to` with another key than `products`, an empty or malformed product list, or a `redeem_by`, `max_redemptions` or `duration_in_months` that is not a positive whole number is refused by the split and execute alike.
- `stripe__create_coupon`, `stripe__retrieve_coupon` and `stripe__list_coupons` answer each coupon with its `applies_to`, so an agent can check the restriction of an existing coupon.

### Read and change webhook endpoints

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/stripe/src/tools.ts, plugins/stripe/src/parts.ts, plugins/stripe/src/execute.ts, plugins/stripe/src/actions.yaml, plugins/stripe/tests/unit/refusals.test.ts, plugins/stripe/tests/unit/execute.test.ts, plugins/stripe/tests/unit/policy.test.ts
spec: ../spec/gateway-risk-model.md#4-the-actions
acceptance:

- `stripe__list_webhook_endpoints` is decided on the mode it names, as `stripe.read-webhook-endpoints`, and never a secret.
- `stripe__update_webhook_endpoint` (url, enabled_events, disabled, description, metadata) is decided on the mode it names, as `stripe.webhook-endpoint-write` and not `stripe.mint-webhook-secret`: an update mints no secret.

## Let my agent steer my Meta ads within a budget ceiling

Spec: [meta-ads](../spec/meta-ads.md).

### Connect my ad accounts with a System User token

status: implemented
creates: account, resource
relieves: a-token-that-can-do-anything
anchors: plugins/meta-ads/src/credential.ts, plugins/meta-ads/src/execute.ts, plugins/meta-ads/tests/unit/credential.test.ts, plugins/meta-ads/tests/unit/plugin.test.ts
spec: ../spec/meta-ads.md#3-account-and-resources

### Read campaigns, ad sets, ads and their results

status: implemented
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/meta-ads/src/parts.ts, plugins/meta-ads/src/execute.ts, plugins/meta-ads/tests/unit/plugin.test.ts
spec: ../spec/meta-ads.md#5-risk-catalog

### Pause ads and adjust spend within the ceiling

status: implemented
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
anchors: plugins/meta-ads/src/money.ts, plugins/meta-ads/src/parts.ts, plugins/meta-ads/tests/unit/plugin.test.ts
spec: ../spec/meta-ads.md#4-the-money-axis

### Prepare and activate campaigns

status: implemented
requires: mission, resource
creates: event
anchors: plugins/meta-ads/src/tools.ts, plugins/meta-ads/src/parts.ts, plugins/meta-ads/src/actions.yaml, plugins/meta-ads/tests/unit/plugin.test.ts
spec: ../spec/meta-ads.md#5-risk-catalog

### Create a campaign whose ad sets carry the budget

status: implemented
requires: mission, resource
creates: event
anchors: plugins/meta-ads/src/call.ts, plugins/meta-ads/src/tools.ts, plugins/meta-ads/tests/unit/plugin.test.ts
spec: ../spec/meta-ads.md#6-classification
acceptance:

- `create_campaign` creates a campaign at Meta again: every creation says whether its ad sets share their budget, as Meta has required since Graph API v24
- The agent may set `is_adset_budget_sharing_enabled`; left out, budget sharing is off
- The field is sent when it is false too
- Any other value than true or false is refused at classification

## Prepare a whole Meta campaign, paused, ready for review

Spec: [meta-ads](../spec/meta-ads.md). Decided P975: one launch act, behind one yes. Decided
P976: Pages and Instagram accounts picked by the mission, uploads and audiences their
own actions (Meta Ads 3.0.0).

### Advertise as the Pages and Instagram accounts the mission picks

status: implemented
creates: resource
relieves: a-token-that-can-do-anything
anchors: plugins/meta-ads/src/credential.ts, plugins/meta-ads/src/execute.ts, plugins/meta-ads/src/resource-types.ts, plugins/meta-ads/tests/unit/campaigns.test.ts
spec: ../spec/meta-ads.md#3-account-and-resources

### Tell my agent what the owner does when no Page or Instagram account is in the mission

status: implemented
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/meta-ads/src/execute.ts, plugins/meta-ads/tests/unit/campaigns.test.ts
spec: ../spec/meta-ads.md#3-account-and-resources

### Find the audiences and pixels a new ad set uses

status: implemented
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/meta-ads/src/call.ts, plugins/meta-ads/src/parts.ts, plugins/meta-ads/tests/unit/campaigns.test.ts
spec: ../spec/meta-ads.md#5-risk-catalog

### Build a customer-list audience from hashed emails

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/meta-ads/src/audiences.ts, plugins/meta-ads/src/parts.ts, plugins/meta-ads/src/actions.yaml, plugins/meta-ads/src/tools.ts, plugins/meta-ads/tests/unit/audiences.test.ts
spec: ../spec/meta-ads.md#5-risk-catalog

### Create a paused ad set within the budget ceiling

status: implemented
requires: mission, resource
creates: event
anchors: plugins/meta-ads/src/call.ts, plugins/meta-ads/src/money.ts, plugins/meta-ads/tests/unit/campaigns.test.ts
spec: ../spec/meta-ads.md#4-the-money-axis

### Import an image or a video into an ad account

status: implemented
requires: mission, resource
creates: event
anchors: plugins/meta-ads/src/call.ts, plugins/meta-ads/src/execute.ts, plugins/meta-ads/tests/unit/campaigns.test.ts
spec: ../spec/meta-ads.md#5-risk-catalog

### Import a video my agent holds as a local file

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/meta-ads.md#5-risk-catalog
acceptance:

- Backlog (P989, assumption): an agent that holds an MP4 on its machine imports it into an ad account of the mission without publishing it at an https address first
- The import is decided as `upload-media` on that ad account, like `upload_video` today, and answers the video id `get_video` reads
- A file over the size the plugin declares is refused before any byte reaches Meta, with that size in the refusal
- Whether the gateway may hold the file on the way (spec §7, "the gateway fetches nothing on the agent's behalf") is decided in the spec before any code

### Build a creative under a Page of the mission

status: implemented
requires: mission, resource
creates: event
anchors: plugins/meta-ads/src/call.ts, plugins/meta-ads/src/parts.ts, plugins/meta-ads/tests/unit/campaigns.test.ts
spec: ../spec/meta-ads.md#6-classification

### Create a paused ad from a creative

status: implemented
requires: mission, resource
creates: event
anchors: plugins/meta-ads/src/call.ts, plugins/meta-ads/tests/unit/campaigns.test.ts
spec: ../spec/meta-ads.md#6-classification

### Launch a reviewed campaign in one act

status: implemented
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
anchors: plugins/meta-ads/src/execute.ts, plugins/meta-ads/tests/unit/campaigns.test.ts
spec: ../spec/meta-ads.md#4-the-money-axis

## Let my agent change my Supabase data in SQL

Spec: [risk model](../spec/gateway-risk-model.md).

### Write rows of a mission's project in SQL, without a migration

status: implemented
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/supabase/src/tools.ts, plugins/supabase/src/parts.ts, plugins/supabase/src/migration-sql.ts, plugins/supabase/src/execute.ts, plugins/supabase/tests/unit/write-sql.test.ts
spec: ../spec/gateway-risk-model.md#72-tools-deliberately-left-out

### Read a service's users, functions or objects without reading its application data

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/gateway-risk-model.md
acceptance:

- After R3, never before: a mission that holds `supabase.auth-read-users` but not `supabase.read-data` lists and reads a project's users; today `list_users` and `get_user` also need `read-data`
- The same for `supabase.functions-read` (`list_functions`, `get_function`, `get_function_body`) and `supabase.storage-object-read` (`list_objects`, `create_signed_url`)
- It widens what existing missions may do, so it is decided apart (Refacto, 2026-12-23), with a line in that release's note
- The configuration reads (`get_project`, `get_auth_config`, `list_function_secrets`, which answers names only, and their kin) stay under `read-data`

## Let my agent ship a change to my Supabase project without leaving it half-done

Asked by fwd.timeslots (2026-12-31): three migrations went through, then the function deploy that
had to follow them failed, and production ran the new schema with the old function.

### Deploy an edge function from a file on the agent's disk, its bytes never through the model

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/vaubaan-gateway-04-surfaces.md#41-quinquies-upload-link--a-file-larger-than-a-call
acceptance:

- A link tool takes the slug, the entrypoint, `verify_jwt`, an optional import map path and the file's size; it is decided and approved as `deploy_function` (deploy and body-write of that function) and answers a `curl -T <file> <link>` command valid 15 minutes, for one `PUT`
- The `PUT` deploys that one file as the function's entrypoint; `curl` prints Supabase's answer (version, `source_sha256`, `ezbr_sha256` when given) and the size and SHA-256 of the bytes the gateway received, which equal `sha256sum <file>` on the agent's side
- A second `PUT`, a late one or a body of another size deploys nothing; each upload is one audit entry of the mission
- Waits for the operator's decision: an upload link that deploys a function, not only stores an object, changes §4.1 quinquies

### Verify each file a function deploy sent

status: implemented
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/supabase/src/functions.ts, plugins/supabase/tests/unit/execute.test.ts
spec: ../spec/gateway-risk-model.md

### Read back the source files a function runs, file by file

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/gateway-risk-model.md
acceptance:

- `get_function_body` asks Supabase for the deployed source files (`Accept: multipart/form-data`, as `supabase functions download --use-api` does) and answers each file's `name`, `size_bytes` and `sha256`, never its content
- For a file deployed unchanged, that `sha256` equals `sha256sum` of the local file and the `sha256` of `deploy_function`'s `sent_files`
- A function Supabase cannot unbundle answers what it can (the bundle's size and SHA-256, as today), with Supabase's reason

### Check a function deploy or a migration before it changes the project

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/gateway-risk-model.md
acceptance:

- `deploy_function` and `apply_migration` take a check mode that changes nothing on the project and answers what Supabase would refuse (a malformed bundle, SQL that does not parse), with Supabase's own words
- A call in check mode records no migration and no function version: `list_migrations` and `get_function` answer as before
- A check is decided like the call it checks, needs the same rights, and counts against no write limit

### Apply several migrations of a project in one call

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/gateway-risk-model.md
acceptance:

- One call carries an ordered list of named migrations; each one is recorded in the project's migration history under its own name, in order
- The call counts once against `supabase.migration-write`, and needs the rights of the most demanding migration it carries
- A migration that fails stops the ones after it, and the answer says which ones were applied and which one failed

## Sort a service's resources where their stakes differ

Spec: [risk model, the plugin contract](../spec/gateway-risk-model.md). Settled by the operator
on 2026-12-13 with the labels model (ADR
[each-label-carries-its-rights-a-mission-picks-labels](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)).

### Put a Railway project's production in its own label

status: implemented
requires: account, resource, label, rule
relieves: a-mission-on-production-i-know-nothing-about
anchors: plugins/railway/src/environments.ts, plugins/railway/src/resource-types.ts, plugins/railway/src/parts.ts, plugins/railway/src/execute.ts, apps/gateway/src/server/migrate-labels/rules-of-labels.ts, plugins/railway/tests/unit/sdk6.test.ts, apps/gateway/tests/integration/execution/railway-environments.test.ts, apps/gateway/tests/integration/store/migrate-labels-later-forms.test.ts
acceptance:

- A Railway account's resources are its projects, under the account, and each project's environments, under their project: a project with production and staging shows two environment resources under it.
- The rule editor offers the `environment` field beside the name, and `environment` = `production` catches the production environment of every project.
- The plugin's default rules, written when the account is connected, put every project in `projects`, an environment whose `environment` is `production` in `protected`, and every other environment in `work`; these labels start with no rights.
- With prod on "demander d'abord" and dev on auto, a deploy to staging passes and a deploy to production in the same project waits for a user of the account.
- A mission moved by the labels migration keeps every call it passed: each environment lands in the label its project was in (the migrated rules name `P` or `P:*`, `p` or `p/*`), whether the discovery comes before the migration or after it; putting production apart is then the owner's re-sort.
- A call naming a project but no environment is decided on every environment of the project when Railway takes none (its services), refused with the environment to name when Railway takes one (its deployments, status and logs), and `create-project`, which names no project of the account, is decided on the root.

### Put one Vercel project's production in its own label

status: proposed
requires: account, resource, label, rule
relieves: a-mission-on-production-i-know-nothing-about
spec: ../spec/gateway-risk-model.md#16-open-points
acceptance:

- A rule on an environment may also test its project's name ("project is shop and name is production"), and the placement reads that parent name on the listed environment and on a call's part alike (risk model §16, a rule on a parent's name)
- On an account with two projects, a label holding only shop's production lets a deploy to shop's production and refuses one to the other project's production, word for word as a resource outside the mission
- Until then the page says that such a rule decides nothing and what it would catch stays in Unsorted; an environment label is exact only on an account with one project, and the account page says so when it holds several
- The plugin's default rules are unchanged: every production in Protected, the other environments in Work

### Sort my Outlook calendars into labels

status: implemented
requires: account, resource, label, rule
relieves: a-token-that-can-do-anything
anchors: plugins/outlook/src/resource-types.ts, plugins/outlook/src/parts.ts, plugins/outlook/src/execute.ts, apps/gateway/src/server/migrate-labels/rules-of-labels.ts, plugins/outlook/tests/unit/sdk6.test.ts, plugins/outlook/tests/unit/execute-calendar.test.ts, apps/gateway/tests/integration/store/migrate-labels-later-forms.test.ts
acceptance:

- An Outlook account's resources are its mailbox and its calendars; each calendar is listed at connect and caught by the rules like a Google calendar.
- A rule `Équipe*` → team on auto and the rest closed lets the agent create an event in "Équipe produit" and refuses one in "Perso".
- Reading free/busy across calendars is decided on the root, the account itself.
- An account connected before calendars were resources lists them at its next discovery; its mailbox stays where it was.
- A mission moved by the labels migration keeps its calendar calls: the label the mailbox lands in also catches the account's calendars (`level calendar`), so a call on `default` passes on the default calendar after the discovery; the owner may split them out.
- A call on `default` before any calendar is discovered is refused; with calendars discovered, it is decided on the default calendar's label, and refused when the mission does not hold it.

### Allow Outlook mail and invitations per person

status: proposed
requires: account, resource, label, rule
relieves: a-token-that-can-do-anything
acceptance:

- An Outlook account's root is the Microsoft account: listing its calendars and reading free/busy are decided there, never on the mailbox or a calendar.
- Who a mail is from or to is a correspondent under the mailbox, and who an event invites an attendee under the calendar: calls name them, nothing lists them, and my rules sort them on the address and its domain.
- Reading mail from someone, drafting or sending to someone, and inviting someone are each allowed per person through the label my rules put them in; a message read before its sender is known is the mailbox's "read mail whoever sent it".
- The internal domains and the allowlists of an account become labels "internal" and "allowlist" of these types, and the account's own address a label "self", with a rule per entry and the rights the old zone carried, the strictest where two meet, and only where that opens nothing the old zones refused; anyone else stays in Unsorted, which holds no right.
- A draft to someone outside the old zones is no longer refused outright: my rules on that person decide.
- Google Calendar and CalDAV invitations follow the same way: each person an event invites or a write concerns is an attendee my rules sort, and a CalDAV change or deletion is refused when the event concerns anyone the call does not name.
- The plugins' default rules give nobody any right: the one they ship sends the account's own address to `self`, a label with no rights, and is not written when the account's address is unknown.

### Sort GitHub branches by their protection

status: proposed
requires: account, resource, label, rule
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- Discovery records each GitHub branch's protection as a rule field, `protection` = `protected` or `unprotected`, read again at every discovery; the old `protected` mark (a yes/no only the SDK 3 suggestions read) does not come back.
- The rule editor offers `protection` beside the name, and a rule `protection` = `protected` → prod catches every branch GitHub protects today, `main` included, whatever its name.
- The plugin's default rules, written when an account is connected, put protected branches in prod and the rest in dev; both labels start with no rights, and an account connected before keeps its own rules.
- A branch GitHub starts or stops protecting changes label at the next discovery, with nothing done by hand; a branch made since the last discovery is placed by the rules that read its name only when no earlier rule reads its protection; otherwise it is in Unsorted until discovery reads its protection (risk model §6). A branch created through the gateway is recorded protected until then, and a refusal on it says it was just created to the mission that created it; any other mission gets the answer of a branch it does not reach.
- Rules written before, by the labels migration or by hand, keep catching what they caught: none names `protection` until a user of the account writes it.

## Let my agent work on my TikTok

Deferred by the owner (2026-12-01): TikTok has two APIs, the Marketing API (ads, TikTok for
Business) and the Content Posting API (organic videos, TikTok for Developers). Both need OAuth with
an app of Vaubaan's: a new provider in the OAuth broker table, a broker image and a gateway
release. Ads need an approved developer app; posting needs TikTok's app review and a separate
Content Posting audit, before which posts are private and limited to five users a day.

### Choose which TikTok API my agent reaches

status: proposed
acceptance:

- The owner has chosen ads or organic posting, and who holds Vaubaan's TikTok developer account.
- A spec `docs/spec/tiktok.md` and an ADR on the OAuth provider exist before any code.
