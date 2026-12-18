---
title: Meta Ads service — spec
status: draft
---

# Meta Ads service — spec

> **Status:** draft, 2026-12-01; budget sharing 2026-12-19. _What_ the Meta Ads service exposes and _why_; _how_: the
> [Meta Ads handbook](../handbook/services/meta-ads.md). Vocabulary:
> [vaubaan-gateway](./vaubaan-gateway.md) §0; risk model:
> [gateway-risk-model](./gateway-risk-model.md).

## 0. Vision

The gateway's **advertising** service on Meta (Facebook and Instagram ads, Marketing API): an agent
reads ad accounts, campaigns, ad sets, ads and their results, pauses what spends badly, adjusts a
budget or a bid **within a ceiling the owner sets**, and prepares new campaigns that spend nothing
until a person, or a mission that accepted it, activates them. The model is organised around **the
money a call commits**: a read and a pause commit none, a budget or a bid commits up to its ceiling,
an activation starts spending.

The person connects with a **System User token** of their own Business Manager, pasted like an API
key: no app of Vaubaan's, no Meta App Review on our side (owner decision, 2026-12-01).

## 1. Vocabulary

An account ([vaubaan-gateway](./vaubaan-gateway.md) §0) is here what one System User token
authenticates: the ad accounts its system user was given.

- **Ad account** — a Meta ad account (`act_<id>`), with its currency; a resource.
- **Campaign**, **ad set**, **ad** — Meta's three levels: a campaign holds ad sets, an ad set
  (budget, bid, audience) holds ads.
- **Status** — `ACTIVE` (spending) or `PAUSED`; deleting and archiving are out of scope.
- **Daily budget** — what an ad set or a campaign may spend per day, in the account's currency.
- **Bid** — the amount an ad set bids per result, when its strategy takes one.
- **Budget sharing** — on a campaign whose ad sets carry the budget, Meta may move up to 20% of an
  ad set's daily budget to its sibling ad sets of the same campaign; set when the campaign is
  created, and Meta requires it be said either way (since Graph API v24).
- **Ceilings** — per ad account, `max_daily_budget` and `max_bid`, in **major units of the
  account's currency** (`["50"]` is 50 EUR on a EUR account); set by the owner, **empty at
  discovery**.
- **Insights** — Meta's reporting: spend, impressions, clicks and results over a period.

## 2. Data model

One plane, `ads`, rooted at `account`: `campaign`, `adset`, `ad`, and the synthetic `insights`. A
write ends in a verb leaf: `pause` or `activate` (each level), `budget` (campaigns and ad sets),
`bid` (ad sets).

## 3. Account and resources

### 3.1 Credential

One **System User token**, made in the person's Business Manager for an app of theirs, with
`ads_read` and `ads_management`, pasted. Its system user names the account. Meta generates a system
user token only for an app the business owns and the system user was given: the connect guide
introduces that app before the token, never assumes it, and names it by what the person sees: the
app whose dashboard shows the use case "Create & manage ads with Marketing API", created with that
use case when the business has none. The guide says what to click first and why after.

### 3.2 Resources

One resource per ad account the system user was assigned (ref: the numeric id, without `act_`),
with its name and currency; the owner may label it and fills its ceilings.

### 3.3 Mission scope

- Every tool but the ad account list names an ad account of the mission, even when the mission
  holds one: an ad account is never deduced, and a refusal names and counts no ad account.
- A campaign, ad set or ad named by id is read first; the call is declined unless it belongs to
  that ad account (§7).
- Lists return only the mission account's objects.

## 4. The money axis

- A budget or a bid is given in **major units** of the account's currency and converted with
  Meta's currency offset (100, or 1 for currencies without cents); an unknown currency is refused.
- **An empty ceiling refuses every change of that kind**; a malformed ceiling counts as empty.
- **An amount above the ceiling is refused at classification**, whatever the mission accepted. The
  refusal repeats the amount given and states no fact of the account: not its ref, its ceiling, its
  currency, nor whether a ceiling is set. One text answers an amount above the ceiling, an empty
  ceiling and an unknown currency, since the ad account named may be outside the mission.
- An activation commits whatever budget the object carries: it is the highest risk.
- **Budget sharing is off unless the agent asks for it** when it creates a campaign: it moves
  money between ad sets of one campaign, never above what their budgets add up to, so it needs no
  ceiling of its own. A created campaign always says whether it shares, false included.

## 5. Risk catalog

Ids are `meta-ads.<name>`.

- `read-ads` — accounts, campaigns, ad sets, ads, insights.
- `pause` — set a campaign, an ad set or an ad to `PAUSED`: spending stops; ads stop showing.
- `budget-write` — change a daily budget or a bid within the ceiling.
- `create-paused` — create a campaign, always `PAUSED`: nothing spends.
- `activate` — set a campaign, an ad set or an ad to `ACTIVE`: **spending starts**; the highest
  risk.
- `uncategorized-write` — the fallback; no tool reaches it.

No risk is qualified by a label: staging versus production is which ad accounts the mission holds.

## 6. Classification

1. Every slice is rooted at the mission's ad account the call names.
2. Ids are digits; anything else is refused, never escaped.
3. Refused at classification: an unknown tool; an argument the tool does not declare; an account
   outside the mission; a budget or a bid with an empty ceiling, above it, or not a positive
   amount; a campaign created with any status but `PAUSED`; an unknown objective; a budget sharing
   choice that is neither true nor false.

## 7. Guarantees at execution

1. The call is classified again right before execution; each request is built field by field.
2. An object named by id is read (`account_id`) before any write or read of it, and the call is
   declined unless it belongs to the named ad account.
3. **The token never reaches the agent**: it travels in the `Authorization` header, never in a URL
   the plugin builds; every answer loses its `paging.next` / `paging.previous` links (Meta writes
   the token into them) and is scrubbed of the token's value.

## 8. Out of scope

Creating ad sets, ads and creatives; audiences; lifetime budgets; deleting or archiving; pixels and
the Conversions API; Pages, Instagram and WhatsApp; spend caps of the ad account; OAuth (Facebook
Login), which would need Meta's App Review of a Vaubaan app.

## 9. Open points

- **Preset budgets are provisional**, as for every service.
- **The ceilings are list metadata** (`["50"]`): the account page does not say their unit; the
  connect guide and the refusal do.
