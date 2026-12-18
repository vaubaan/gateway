---
title: Meta Ads plugin
tracks:
  - plugins/meta-ads/src/
  - plugins/meta-ads/README.md
  - plugins/meta-ads/porting/
last_reviewed: 2026-12-18
---

# Meta Ads plugin — handbook

`@vaubaan/plugin-meta-ads`: the Marketing API (Graph API v27.0) with a pasted System User token. The
model and its reasons are product rules: spec [`meta-ads.md`](../../spec/meta-ads.md).

> 5.x tree, regenerated when 5.x is removed; the SDK 6 tree is under Invariants.

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
business  · root, the account itself
│  ▸ List the ad accounts of the mission
└─ ad account  · sorted by rules on name (`client-*`) or by hand
   │  ▸ Read campaigns, ad sets, ads and results
   │  ▸ Pause a campaign, an ad set or an ad
   │  ▸ Change a daily budget or a bid, within the ceiling
   │  ▸ Create a paused campaign
   │  ▸ Activate a campaign, an ad set or an ad
   │  ▸ Uncategorized write
   └─ campaign
      └─ ad set
         └─ ad
```

<!-- resource-tree:end -->

## Start here

- [`src/money.ts`](../../../plugins/meta-ads/src/money.ts) — Meta's currency offsets, the ceilings,
  major ↔ minor units.
- [`src/call.ts`](../../../plugins/meta-ads/src/call.ts) — `readCall`, the one reader: account,
  ids, the ceiling check, the slices, the request and the object to check first.
- [`src/execute.ts`](../../../plugins/meta-ads/src/execute.ts) — the ownership check,
  `withholdToken`, the 190 → 401 mapping, discovery.
- [`src/parts.ts`](../../../plugins/meta-ads/src/parts.ts) — SDK 6: the parts of a call, from the
  slices of `readCall`; [`src/actions.yaml`](../../../plugins/meta-ads/src/actions.yaml) and
  [`src/resource-types.ts`](../../../plugins/meta-ads/src/resource-types.ts) declare what they name.

## The ceilings

Each ad account resource carries two metadata lists, **empty at discovery**, that the owner fills
on the account page:

| Key                | Format   | Meaning                                                              |
| ------------------ | -------- | -------------------------------------------------------------------- |
| `max_daily_budget` | `["50"]` | 50 per day, in **major units of the ad account's currency** (EUR, …) |
| `max_bid`          | `["2"]`  | 2 per bid, in major units of the ad account's currency               |

One value, digits with at most two decimals. An empty, malformed or multi-value list counts as no
ceiling: every budget (or bid) change on that account is refused. An amount above the ceiling is
refused at classification, whatever the mission accepted, with a sentence such as `daily_budget:
80 EUR is above the ceiling of ad account 123: 50 EUR/day, in major units of the account's
currency`. The account page does not say the unit; the connect guide, this table, the field's help
and the refusal do.

## Invariants

- **Amounts are major units**: `25.5` on a EUR account is sent as `daily_budget=2550`; on a JPY
  account (offset 1) `2550` is sent as `2550`. A currency outside Meta's table is refused.
- **Ownership before action**: a campaign, ad set or ad named by id is read
  (`GET /<id>?fields=account_id`) and the call declined unless it belongs to the named ad account.
  Lists go through `/act_<id>/…`, so they never leave the account.
- **Created paused**: `status` is not an argument of `create_campaign`; the plugin sends `PAUSED`.
  Activating is `activate`, the highest risk (not accepted at Careful).
- **The token never reaches the agent**: it travels in `Authorization: Bearer`; answers lose
  `paging.next` and `paging.previous` (Meta writes `access_token=` into them; `paging.cursors.after`
  is kept for the next page) and any occurrence of the token's value is replaced.
- Requests are built field by field (form fields); undeclared arguments are refused.
- **The tree (SDK 5.0, ADR
  [a-plugin-declares-its-resource-tree-from-root](../../decisions/a-plugin-declares-its-resource-tree-from-root.md)):**
  root is the "business" (the Business Manager); the grant level keeps the entity `account`,
  worded "ad account". `list_ad_accounts` emits the root leaf `ad-accounts-list.R`, matched by
  `read-ad-accounts` ("List ad accounts", at root), split from `read-ads` with
  `carries_rights_of`; `read-ads` (`account[**].R`) no longer matches it. Every other group and the
  fallback sit at the ad account.
- **SDK 6: the business is the root resource.** Discovery lists it first, ref = the system user's
  id (`GET /me`, the one id Meta gives for what the token stands for), then each ad account with
  `type: account` and `parent` = that id. `list_ad_accounts` is the one part on the root, declined
  when discovery listed no root; the ad account type keeps the id `account`, worded "ad account".
  The ceilings stay metadata of the ad account, read by `readCall` as before. The six actions keep
  their 5.x ids; only the fallback `meta-ads.uncategorized-write` drops (`tombe`).

## Use cases and default limits

The test kit replays the use cases of [`src/demo.ts`](../../../plugins/meta-ads/src/demo.ts) on an invented business with two ad accounts, each with its currency and ceilings
and counts the calls of a busy working day per action (`tests/unit/sdk6.test.ts`): a heavy day,
not an average one, and every action reached by at least one use case. Each default limit is that
day times the headroom of the action's row (risk model §4.6: about twice the day for a harmless
read, tight for an act that cannot be repaired), rounded up to the next number of 1, 2, 3, 4, 5, 6,
8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100…: ×2 in row 1 (harmless), ×1.5 in row 2 (worth a
look), ×1.25 in row 3 (repairable at a price), ×1 in row 4 (cannot be repaired). The templates then
multiply it by 1, 3 or 10 (Careful, Trusting, Autonomous), so a low default stays workable. The
rate ceilings are the 5.x rate limits, unchanged: they protect the service's API, never a user's
right.

Use cases (runs per busy day): read yesterday’s results by campaign and by ad set (4), look at one ad set and its ads before deciding (8), pause an ad set whose cost per sale doubled (6), raise the daily budget of the best ad set and trim its bid, within the ceilings (4), create the winter sale campaign, paused, for review (2), switch on a campaign a person reviewed (2).

| Action                                                                       | Row | Busy day | Default limit |
| ---------------------------------------------------------------------------- | --- | -------- | ------------- |
| List the ad accounts of the mission (`meta-ads.read-ad-accounts`)            | 1   | 4        | 8 per day     |
| Read campaigns, ad sets, ads and results (`meta-ads.read-ads`)               | 1   | 56       | 120 per day   |
| Pause a campaign, an ad set or an ad (`meta-ads.pause`)                      | 1   | 6        | 12 per day    |
| Change a daily budget or a bid, within the ceiling (`meta-ads.budget-write`) | 3   | 8        | 10 per day    |
| Create a paused campaign (`meta-ads.create-paused`)                          | 1   | 2        | 4 per day     |
| Activate a campaign, an ad set or an ad (`meta-ads.activate`)                | 4   | 2        | 2 per day     |

## Traps

- **An invalid or expired token is a 400 with `code: 190`**, not a 401: `request` rethrows it as
  `UpstreamAuthError(401)` so the host marks the account expired.
- If the person's app requires **App Secret Proof** (app settings), every call is refused: the
  plugin does not hold the app secret. Turn the setting off for that app.
- A token generated with an expiry (60 days) stops then; the guide asks for "Never".
- Graph versions expire about two years after release: `GRAPH_VERSION` in `identity.ts` moves with
  a plugin release.
- A budget on a campaign (Advantage campaign budget) and on its ad sets are exclusive at Meta: a
  change on the wrong level is Meta's 400, passed to the agent.

## Outside the repo

- **An app of the business**, before any token: the token dialog starts with "Select app" and offers
  only apps the business owns and the system user was given. The guide has the person pick it by
  what its dashboard on [Meta for Developers](https://developers.facebook.com/apps) shows, the use
  case "Create & manage ads with Marketing API" (a Business app; a non-Business app shows "Create &
  manage app ads with Meta Ads Manager" instead: not that one), or create one with that use case,
  connected to the business. The guide names no app: each business has its own.
- Meta's app dashboard speaks of **use cases, no longer of products** (seen on the operator's
  screens, December 2026): left menu Dashboard, Required actions, Use cases, Testing/Review,
  Publish, App settings › Basic / Advanced, App roles. `ads_read` and `ads_management` are added by
  customizing the "Create & manage ads with Marketing API" use case.
- **The guide says what to click first, why after** (operator, 2026-12-18: "type Business,
  Marketing API, Require App Secret" read as jargon). Each app step is a click on what the dashboard
  shows; "Require App Secret" is a short check after the app is chosen, and every check says there
  is nothing to do when it already holds.
- In **Business Settings › Users › System users**: a system user, assigned the ad accounts with
  "Manage campaigns" **and the app with "Manage app"**, then a token: Select app › Token expiration
  "Never" › `ads_read` and `ads_management`. No Meta App Review: standard access suffices for an
  app managing its own business's ad accounts.
- Sources, read 2026-12-18 on developers.facebook.com (_fallback: Context7 missing — check by hand
  at the next refresh_): System users overview (the business must own an app, same business as the
  system user), Install apps and generate tokens (the guide's `docsUrl`), Managed Partner Ads ›
  Assign permissions to system user ("Apps" › "Manage App") and › Generate access token for system
  user ("Select your app from the drop-down menu"), Marketing API › Authorization (standard access
  for one's own ad accounts).
- The owner labels each ad account and fills its two ceilings in the gateway.

## Debug

- `has no max_daily_budget ceiling` → set `["50"]` (your amount) on the ad account's page.
- `… is above the ceiling …` → the mission cannot go higher; the owner raises the ceiling.
- `X does not belong to ad account Y` → the id is of another ad account; name that account (it must
  be in the mission).
