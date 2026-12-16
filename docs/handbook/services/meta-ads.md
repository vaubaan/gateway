---
title: Meta Ads plugin
tracks:
  - plugins/meta-ads/src/
  - plugins/meta-ads/README.md
last_reviewed: 2026-12-16
---

# Meta Ads plugin — handbook

`@vaubaan/plugin-meta-ads`: the Marketing API (Graph API v27.0) with a pasted System User token. The
model and its reasons are product rules: spec [`meta-ads.md`](../../spec/meta-ads.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/paths.ts` and `src/risk-catalog.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. ▸ marks the macro-actions a label of that level offers (risk model §4.7).

```text
business  · root, the account itself
│  ▸ List ad accounts
└─ ad account  · ticked by a mission · your labels by name (`client-*`) or by hand
   │  ▸ Read ads and results
   │  ▸ Pause and adjust spend
   │  ▸ Prepare and launch campaigns
   │  ▸ Anything else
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

- In **Business Settings › Users › System users**: a system user, assigned the ad accounts with
  "Manage campaigns", and a token for an app of the business with `ads_read` and `ads_management`,
  expiry "Never". No Meta App Review: the app only manages its own business's ad accounts.
- The owner labels each ad account and fills its two ceilings in the gateway.

## Debug

- `has no max_daily_budget ceiling` → set `["50"]` (your amount) on the ad account's page.
- `… is above the ceiling …` → the mission cannot go higher; the owner raises the ceiling.
- `X does not belong to ad account Y` → the id is of another ad account; name that account (it must
  be in the mission).
