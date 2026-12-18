---
title: Meta Ads plugin
tracks:
  - plugins/meta-ads/src/
  - plugins/meta-ads/README.md
last_reviewed: 2026-12-18
---

# Meta Ads plugin — handbook

`@vaubaan/plugin-meta-ads`: the Marketing API (Graph API v27.0) with a pasted System User token. The
model and its reasons are product rules: spec [`meta-ads.md`](../../spec/meta-ads.md).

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
