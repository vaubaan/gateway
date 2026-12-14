---
title: Give my agent my product's services
status: proposed
actors: [developer, team-lead]
spec: ../spec/vaubaan-gateway.md
last_reviewed: 2026-12-12
---

# Give my agent my product's services

As a developer, I want my agent to reach the services my product runs on (its analytics, its
video, its email) through a mission, so that it can read and change them under the limits I set
instead of holding my keys.

## Let my agent work on my PostHog analytics

Spec: [posthog](../spec/posthog.md).

### Connect a PostHog account with a personal API key

status: proposed
creates: account, resource
relieves: a-token-that-can-do-anything
spec: ../spec/posthog.md#3-account-and-resources
acceptance:

- Pasting a personal API key and its cloud region (US or EU) connects the account; a key PostHog refuses in that region is refused with a message saying to check the key or the region.
- Each project the key reaches becomes one resource, named after the project.
- The connect page names the scopes to tick and which tools each one serves.

### Read dashboards, insights, flags, experiments and errors of a mission's project

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/posthog.md#5-risk-catalog
acceptance:

- Every read tool answers for the project of the mission and refuses a project outside it.
- A read touches only `posthog.read-analytics`.

### Query a project's events in SQL under a permission of its own

status: proposed
requires: mission, resource
creates: event
spec: ../spec/posthog.md#5-risk-catalog
acceptance:

- `posthog__execute-sql` touches `posthog.read-events`, never `posthog.read-analytics`.
- A mission holding only the analytics reads is refused the SQL tool, with the permission named.

### Save insights, dashboards and annotations

status: proposed
requires: mission, resource
creates: event
spec: ../spec/posthog.md#5-risk-catalog
acceptance:

- Creating an insight, a dashboard or an annotation touches `posthog.analysis-write`.
- An annotation is always created on the project, never on the organization.

### Change or delete a feature flag

status: proposed
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
spec: ../spec/posthog.md#5-risk-catalog
acceptance:

- Creating, updating, enabling or disabling a flag touches `posthog.flag-write`.
- Deleting a flag touches `posthog.flag-write` and `posthog.flag-delete`.
- Under the Careful trust level, each of these waits for a yes.

## Let my agent work on my Mux videos

Spec: [mux](../spec/mux.md).

### Connect a Mux environment with an access token

status: proposed
creates: account, resource
relieves: a-token-that-can-do-anything
spec: ../spec/mux.md#3-account-and-resources
acceptance:

- Pasting an access token's id and secret connects the account, named after its organization and environment.
- The account has one resource, the token's environment.

### Read the videos and live streams of an environment

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/mux.md#4-secrets
acceptance:

- Assets, uploads, live streams and playback metrics read touch `mux.read-video` only.
- No answer carries a stream key: every `stream_key` field is withheld.

### Import, publish or delete a video

status: proposed
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
spec: ../spec/mux.md#5-risk-catalog
acceptance:

- Importing a video from an https URL touches `mux.asset-write`; any other scheme is refused.
- Adding a public playback id touches `mux.playback-write` and `mux.playback-public`; a signed one `mux.playback-write` only.
- Deleting an asset touches `mux.asset-write` and `mux.asset-delete`.

### Run a live stream

status: proposed
requires: mission, resource
creates: event
spec: ../spec/mux.md#5-risk-catalog
acceptance:

- Creating, enabling, disabling a live stream or resetting its key touches `mux.live-write`; deleting it also `mux.live-delete`.
- A reset stream key is not returned to the agent.

## Let my agent send my Brevo emails

Spec: [brevo](../spec/brevo.md).

### Connect a Brevo account with an API key

status: proposed
creates: account, resource
relieves: a-token-that-can-do-anything
spec: ../spec/brevo.md#3-account-and-resources
acceptance:

- Pasting an API key connects the account, named after its email or company.
- Each sending domain and each contact list becomes a resource; a domain's zone lists start empty.

### Send a transactional email by who it goes to

status: proposed
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
spec: ../spec/brevo.md#4-identity-zoning
acceptance:

- A send touches the risk of its worst recipient zone; a sender off the mission's domains is refused.
- A batch of versions also touches `brevo.send-batch`; a single send to more than 50 recipients is refused.
- An external send from a domain labelled other than staging or dev is refused whatever the mission accepted.

### Draft and send a campaign to a list

status: proposed
requires: mission, resource
creates: event
spec: ../spec/brevo.md#5-risk-catalog
acceptance:

- Creating a campaign touches `brevo.campaign-draft`; sending it touches `brevo.campaign-send`.
- A campaign whose lists are not exactly the named mission list is not sent.

### Manage the contacts of a list

status: proposed
requires: mission, resource
creates: event
spec: ../spec/brevo.md#5-risk-catalog
acceptance:

- Reading a list's contacts touches `brevo.read-lists`; creating a contact or changing membership touches `brevo.contact-write`.
- A list outside the mission is refused.

### Write the transactional templates of a mission's sending domains

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/brevo/src/tools.ts, plugins/brevo/src/call.ts, plugins/brevo/src/execute.ts, plugins/brevo/src/risk-catalog.yaml, plugins/brevo/tests/unit/plugin.test.ts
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
anchors: plugins/stripe/src/tools.ts, plugins/stripe/src/classify.ts, plugins/stripe/src/execute.ts, plugins/stripe/src/risk-catalog.yaml, plugins/stripe/tests/unit/classify.test.ts, plugins/stripe/tests/unit/execute.test.ts, plugins/stripe/tests/unit/policy.test.ts
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog
acceptance:

- `stripe__create_price` accepts `tax_behavior` (inclusive, exclusive, unspecified), `lookup_key` and `transfer_lookup_key`; any other value of `tax_behavior` is refused.
- It touches `stripe.catalog-write` on the named product; `transfer_lookup_key` also touches a write on another price of the account, under the same risk.

### Read and change coupons and promotion codes

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/stripe/src/tools.ts, plugins/stripe/src/classify.ts, plugins/stripe/src/execute.ts, plugins/stripe/src/risk-catalog.yaml, plugins/stripe/tests/unit/classify.test.ts, plugins/stripe/tests/unit/execute.test.ts, plugins/stripe/tests/unit/policy.test.ts
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog
acceptance:

- `stripe__list_coupons`, `stripe__retrieve_coupon` and `stripe__list_promotion_codes` touch `stripe.read-catalog`.
- `stripe__update_coupon` (name, metadata) and `stripe__update_promotion_code` (active, metadata) touch `stripe.catalog-write`; on a live resource they wait for a yes wherever the mission asks one for the catalog.

### Create a coupon limited to products, a date or a number of uses

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/stripe/src/tools.ts, plugins/stripe/src/read-tools.ts, plugins/stripe/src/classify.ts, plugins/stripe/src/execute.ts, plugins/stripe/tests/unit/classify.test.ts, plugins/stripe/tests/unit/execute.test.ts, plugins/stripe/tests/unit/policy.test.ts
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog
acceptance:

- `stripe__create_coupon` accepts `applies_to` (`{ products: [prod_…] }`), `redeem_by` (a Unix timestamp), `max_redemptions` and `duration_in_months` (with `duration: repeating`), sent to Stripe as they are; it still touches `stripe.catalog-write` on a new coupon, and naming products touches no product.
- An `applies_to` with another key than `products`, an empty or malformed product list, or a `redeem_by`, `max_redemptions` or `duration_in_months` that is not a positive whole number is refused by classify and execute alike.
- `stripe__create_coupon`, `stripe__retrieve_coupon` and `stripe__list_coupons` answer each coupon with its `applies_to`, so an agent can check the restriction of an existing coupon.

### Read and change webhook endpoints

status: implemented
requires: mission, resource
creates: event
relieves: an-agent-that-keeps-hitting-walls
anchors: plugins/stripe/src/tools.ts, plugins/stripe/src/classify.ts, plugins/stripe/src/execute.ts, plugins/stripe/src/risk-catalog.yaml, plugins/stripe/tests/unit/classify.test.ts, plugins/stripe/tests/unit/execute.test.ts, plugins/stripe/tests/unit/policy.test.ts
spec: ../spec/gateway-risk-model.md#4-the-risk-catalog
acceptance:

- `stripe__list_webhook_endpoints` touches the new risk `stripe.read-webhook-endpoints` and never a secret.
- `stripe__update_webhook_endpoint` (url, enabled_events, disabled, description, metadata) touches `stripe.webhook-endpoint-write` and not `stripe.mint-webhook-secret`: an update mints no secret.

## Let my agent steer my Meta ads within a budget ceiling

Spec: [meta-ads](../spec/meta-ads.md).

### Connect my ad accounts with a System User token

status: proposed
creates: account, resource
relieves: a-token-that-can-do-anything
spec: ../spec/meta-ads.md#3-account-and-resources
acceptance:

- Pasting a System User token connects the account, named after its system user; each ad account it was given becomes a resource with its currency.
- A new ad account has empty ceilings `max_daily_budget` and `max_bid`, which the owner sets as `["50"]` in major units of its currency.

### Read campaigns, ad sets, ads and their results

status: proposed
requires: mission, resource
relieves: an-agent-that-keeps-hitting-walls
spec: ../spec/meta-ads.md#5-risk-catalog
acceptance:

- Reads touch `meta-ads.read-ads` only; an object of another ad account is not read.
- No answer carries the token: paging links are dropped and its value is withheld.

### Pause ads and adjust spend within the ceiling

status: proposed
requires: mission, resource
creates: event
delivers: stopped-at-the-right-place
spec: ../spec/meta-ads.md#4-the-money-axis
acceptance:

- Pausing touches `meta-ads.pause`; a budget or a bid within the ceiling touches `meta-ads.budget-write`.
- A budget or a bid above the ceiling, or with no ceiling set, is refused whatever the mission accepted, the refusal naming the ceiling and the currency.

### Prepare and activate campaigns

status: proposed
requires: mission, resource
creates: event
spec: ../spec/meta-ads.md#5-risk-catalog
acceptance:

- A created campaign is always paused and touches `meta-ads.create-paused`.
- An activation touches `meta-ads.activate`, not accepted at the Careful trust level.

## Sort a service's resources where their stakes differ

Spec: [risk model, the plugin contract](../spec/gateway-risk-model.md). Settled by the operator
on 2026-12-13 with the labels model (ADR
[each-label-carries-its-rights-a-mission-picks-labels](../decisions/each-label-carries-its-rights-a-mission-picks-labels.md)).

### Put a Railway project's production in its own label

status: implemented
requires: account, resource, label, rule
relieves: a-mission-on-production-i-know-nothing-about
anchors: plugins/railway/src/environments.ts, plugins/railway/src/paths.ts, plugins/railway/src/classify.ts, plugins/railway/src/execute.ts, apps/gateway/src/server/migrate-labels/rules-of-labels.ts, plugins/railway/tests/unit/classify.test.ts, apps/gateway/tests/integration/execution/railway-environments.test.ts, apps/gateway/tests/integration/store/migrate-labels-later-forms.test.ts
acceptance:

- A Railway account's resources are the environments of its projects, not the projects: a project with production and staging shows two resources.
- The rule editor offers the `environment` field beside the name, and `environment` = `production` catches the production environment of every project.
- The plugin's preset writes `environment` = `production` → prod, then `*` → dev; its labels start closed.
- With prod on "demander d'abord" and dev on auto, a deploy to staging passes and a deploy to production in the same project waits for a validator.
- An account connected when Railway granted projects lists its environments at its next discovery; the old project resources leave, with nothing kept for them.
- A mission moved by the labels migration keeps every call it passed: each environment lands in the label its project was in (the migrated rules name `P` or `P:*`, `p` or `p/*`), whether the discovery comes before the migration or after it; putting production apart is then the owner's re-sort.
- A call naming a project but no environment (its services, its deployments, `create-project`) names no environment and is decided on "account".

### Sort my Outlook calendars into labels

status: implemented
requires: account, resource, label, rule
relieves: a-token-that-can-do-anything
anchors: plugins/outlook/src/paths.ts, plugins/outlook/src/classify.ts, plugins/outlook/src/execute.ts, apps/gateway/src/server/migrate-labels/rules-of-labels.ts, plugins/outlook/tests/unit/classify.test.ts, plugins/outlook/tests/unit/execute-calendar.test.ts, apps/gateway/tests/integration/store/migrate-labels-later-forms.test.ts
acceptance:

- An Outlook account's resources are its mailbox and its calendars; each calendar is listed at connect and caught by the rules like a Google calendar.
- A rule `Équipe*` → team on auto and the rest closed lets the agent create an event in "Équipe produit" and refuses one in "Perso".
- Reading free/busy across calendars stays in "account", never in "open".
- An account connected before calendars were resources lists them at its next discovery; its mailbox stays where it was.
- A mission moved by the labels migration keeps its calendar calls: the label the mailbox lands in also catches the account's calendars (`level calendar`), so a call on `default` passes on the default calendar after the discovery; the owner may split them out.
- A call on `default` before any calendar is discovered names none and is decided on "account"; with calendars discovered, it is decided on the default calendar's label, and refused when the mission does not hold it.

### Sort GitHub branches by their protection

status: proposed
requires: account, resource, label, rule
relieves: a-mission-on-production-i-know-nothing-about
acceptance:

- Discovery records each GitHub branch's protection as a rule field, `protection` = `protected` or `unprotected`, read again at every discovery; the old `protected` mark (a yes/no only the SDK 3 suggestions read) does not come back.
- The rule editor offers `protection` beside the name, and a rule `protection` = `protected` → prod catches every branch GitHub protects today, `main` included, whatever its name.
- The plugin offers a preset "protected branches in prod, the rest in dev"; its labels start closed, and nothing is written until the owner picks it.
- A branch GitHub starts or stops protecting changes label at the next discovery, with nothing done by hand; a branch made since the last discovery is placed by the rules that read its name only, until discovery reads its protection.
- Rules written before, by the labels migration or by hand, keep catching what they caught: none names `protection` until an owner writes it.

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
