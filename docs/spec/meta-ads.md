---
title: Meta Ads service — spec
status: draft
---

# Meta Ads service — spec

> **Status:** draft, 2026-12-01; budget sharing 2026-12-19; whole campaigns 2026-12-25 (launch
> decided, P975; Pages, imports and audiences decided 2026-12-26, P976, §10). _What_ the Meta Ads service exposes and _why_; _how_:
> the [Meta Ads handbook](../handbook/services/meta-ads.md). Vocabulary:
> [vaubaan-gateway](./vaubaan-gateway.md) §0; risk model:
> [gateway-risk-model](./gateway-risk-model.md).

## 0. Vision

The gateway's **advertising** service on Meta (Facebook and Instagram ads, Marketing API): an agent
reads ad accounts, campaigns, ad sets, ads and their results, pauses what spends badly, adjusts a
budget or a bid **within a ceiling the owner sets**, and **prepares whole campaigns** (ad sets,
images and videos, creatives, ads) that spend nothing until a person, or a mission that accepted
it, launches them. The model is organised around **the money a call commits**: a read, a pause and
a paused creation commit none, a budget or a bid commits up to its ceiling, an activation or a
launch starts spending. A second axis is **whose name an ad speaks in**: an ad shows under a
Facebook Page and an Instagram account, which the mission picks like an ad account.

The person connects with a **System User token** of their own Business Manager, pasted like an API
key: no app of Vaubaan's, no Meta App Review on our side (owner decision, 2026-12-01).

## 1. Vocabulary

An account ([vaubaan-gateway](./vaubaan-gateway.md) §0) is here what one System User token
authenticates: the ad accounts, Pages and Instagram accounts its system user was given.

- **Business** — the Business Manager whose system user the token belongs to; the root resource.
- **Ad account** — a Meta ad account (`act_<id>`), with its currency; a resource.
- **Page** — a Facebook Page the system user may advertise for; a resource. An ad shows under it.
- **Instagram account** — an Instagram professional account the system user reaches; a resource.
  An ad shown on Instagram speaks in its name.
- **Campaign**, **ad set**, **ad** — Meta's three levels: a campaign holds ad sets, an ad set
  (budget, bid, audience, placements, conversion) holds ads.
- **Creative** — what an ad shows: an image, a video or a carousel of 2 to 10 cards, with its text,
  link and call to action, under a Page and possibly an Instagram account.
- **Image**, **video** — media imported into an ad account's library; an image is known by its
  hash, a video by its id once Meta has processed it.
- **Custom audience** — an audience of the ad account (customer list, website visitors, lookalike),
  known by its name, kind and approximate size; an ad set may target or exclude it.
- **Member hash** — the SHA-256 of a trimmed, lowercased email, written as 64 lowercase
  hexadecimal characters; the only form a member of a customer-list audience takes on its way
  through the gateway.
- **Pixel** — a Meta pixel of the ad account; an ad set optimising for conversions names one and
  the conversion event it counts.
- **Status** — `ACTIVE` (spending) or `PAUSED`; deleting and archiving are out of scope.
- **Daily budget** — what an ad set or a campaign may spend per day, in the account's currency.
- **Bid** — the amount an ad set bids per result, when its strategy takes one.
- **Budget sharing** — on a campaign whose ad sets carry the budget, Meta may move up to 20% of an
  ad set's daily budget to its sibling ad sets of the same campaign; set when the campaign is
  created, and Meta requires it be said either way (since Graph API v24).
- **Ceilings** — per ad account, `max_daily_budget` and `max_bid`, in **major units of the
  account's currency** (`["50"]` is 50 EUR on a EUR account); set by the owner, **empty at
  discovery**.
- **Launch** — one act that activates a paused campaign with its ad sets and ads.
- **Insights** — Meta's reporting: spend, impressions, clicks and results over a period.

## 2. Data model

The business is the root. Under it: ad accounts, Pages and Instagram accounts, each a resource.
Inside an ad account: `campaign`, `adset`, `ad`, `creative`, `image`, `video`, `audience`, `pixel`,
and the synthetic `insights`; none of them is a resource. A write ends in a verb: `pause` or
`activate` (each level), `budget` (campaigns and ad sets), `bid` (ad sets), `create` (campaigns,
ad sets, creatives, ads), `upload` (images, videos), `launch` (campaigns).

## 3. Account and resources

### 3.1 Credential

One **System User token**, made in the person's Business Manager for an app of theirs, pasted. Its
system user names the account. It carries `ads_read` and `ads_management` to read and steer ads,
and `pages_show_list`, `pages_manage_ads` and `pages_read_engagement` to list the Pages an ad may
speak for; no Instagram permission (the Marketing API use case offers none). In Business Settings,
the system user is given the ad accounts ("Manage campaigns"), the app ("Manage app"), and each
Page with the task "Advertise"; an Instagram account is added to the ad accounts that advertise as
it.

Meta generates a system user token only for an app the business owns and the system user was
given: the connect guide introduces that app before the token, never assumes it, and names it by
what the person sees: the app whose dashboard shows the use case "Create & manage ads with
Marketing API", created with that use case when the business has none. The guide says what to
click first and why after. A token made before 3.0.0 lacks the Page permissions: the account still
reads and steers ads, lists no Page, and the guide says to generate a new token.

### 3.2 Resources

- The business, root, known by its system user's id.
- One resource per ad account the system user was assigned (ref: the numeric id, without `act_`),
  with its name and currency; the owner may label it and fills its ceilings.
- One resource per Page the system user may advertise for, and one per Instagram account its ad
  accounts may advertise as (ref: Meta's numeric id), each with its name.

A mission picks Pages and Instagram accounts as it picks ad accounts (ADR
[a-meta-page-is-a-resource-the-mission-picks](../decisions/a-meta-page-is-a-resource-the-mission-picks.md)).

### 3.3 Mission scope

- Every tool but the lists of the mission's ad accounts, Pages and Instagram accounts names an ad
  account of the mission, even when the mission holds one: an ad account is never deduced, and a
  refusal names and counts no ad account.
- A campaign, ad set, ad, creative, audience, pixel, image or video named by id is checked before
  the call; the call is declined unless it belongs to that ad account (§7).
- A creative names a Page, and an Instagram account when it shows on Instagram: each must be a
  resource of the mission. One outside it gets the refusal a nonexistent one gets, which names it
  no more than the agent did and states no fact of it.
- Lists return only the mission account's objects; the lists of Pages and Instagram accounts are
  the mission's resources, answered by the gateway, and read nothing at Meta.

## 4. The money axis

- A budget or a bid is given in **major units** of the account's currency and converted with
  Meta's currency offset (100, or 1 for currencies without cents); an unknown currency is refused.
- **An empty ceiling refuses every change of that kind**; a malformed ceiling counts as empty.
- **An amount above the ceiling is refused at classification**, whatever the mission accepted. The
  refusal repeats the amount given and states no fact of the account: not its ref, its ceiling, its
  currency, nor whether a ceiling is set. One text answers an amount above the ceiling, an empty
  ceiling and an unknown currency, since the ad account named may be outside the mission.
- **A new ad set's daily budget and bid meet the same ceilings**, with the same refusal. A lifetime
  budget is refused: no ceiling bounds it yet.
- **Everything is created paused**: campaigns, ad sets and ads. Status is never an argument of a
  creation. Nothing spends until an activation or a launch.
- An activation commits whatever budget the object carries; **a launch commits the daily budgets
  of every ad set it activates**. Before a launch activates anything, each of those budgets and
  bids is checked again against the ceilings of the moment; one above them declines the whole
  launch. The launch activates the ads, then the ad sets, then the campaign last: while the
  campaign is paused nothing spends, so a launch that stops halfway has spent nothing, and its
  answer says what it activated.
- **Budget sharing is off unless the agent asks for it** when it creates a campaign: it moves
  money between ad sets of one campaign, never above what their budgets add up to, so it needs no
  ceiling of its own. A created campaign always says whether it shares, false included.

## 5. Risk catalog

Ids are `meta-ads.<name>`. On the business:

- `read-ad-accounts` — the mission's ad accounts and their ceilings.
- `read-pages` — the mission's Pages and Instagram accounts.

On an ad account:

- `read-ads` — campaigns, ad sets, ads, creatives, pixels, insights, a video's processing.
- `read-audiences` — the custom audiences: names, kinds, approximate sizes. Apart from `read-ads`
  because an audience is made of the business's customers, even when only its size comes back.
- `create-audience` — create a customer-list custom audience on the ad account (name,
  description, where the list comes from), empty: nothing targets it until an ad set names it.
- `add-audience-members` — add members to a custom audience of the ad account, as member hashes,
  up to Meta's 10,000 per call. Apart from `create-audience` because the hashes of the business's
  customers leave for Meta, many at a time.
- `pause` — set a campaign, an ad set or an ad to `PAUSED`: spending stops; ads stop showing.
- `budget-write` — change a daily budget or a bid within the ceiling.
- `create-paused` — create a campaign, an ad set, a creative or an ad, always paused: nothing
  spends.
- `upload-media` — import an image or a video into the ad account's library: nothing shows until an
  ad uses it. Apart from `create-paused` so that its daily limit counts files, not campaigns.
- `activate` — set a campaign, an ad set or an ad to `ACTIVE`, or launch a campaign: **spending
  starts**; the highest risk. A launch is one call, so a mission that asks a yes for an activation
  asks it once for the whole campaign.

On a Page, and on an Instagram account:

- `advertise-as-page`, `advertise-as-instagram` — build a creative that speaks in this Page's or
  this account's name. Public once launched, so it is worth a look even before.

No risk is qualified by a label: staging versus production is which ad accounts the mission holds.

## 6. Classification

1. Every slice is rooted at the mission's ad account the call names; a creative adds one part on
   its Page and one on its Instagram account.
2. Ids are digits, an image hash is hexadecimal; anything else is refused, never escaped.
3. Refused at classification: an unknown tool; an argument the tool does not declare; an account
   outside the mission; a budget or a bid with an empty ceiling, above it, or not a positive
   amount; a lifetime budget; a campaign created with any status but `PAUSED`; an unknown
   objective; a budget sharing choice that is neither true nor false; an image larger than 8 MB
   once decoded, or not base64; a video address that is not `https`; a carousel of fewer than 2
   or more than 10 cards; a Page or an Instagram account outside the mission.

## 7. Guarantees at execution

1. The call is classified again right before execution; each request is built field by field.
2. An object named by id is read (`account_id`) before any write or read of it, and the call is
   declined unless it belongs to the named ad account. An audience, a pixel, an image or a video is
   checked against the ad account's own list.
3. **No email passes the gateway**: a member that is not a member hash refuses the whole call
   before anything reaches Meta, an uppercase hash included; no hash is written to a log line, an
   error message or a refusal text.
4. **The gateway fetches nothing on the agent's behalf**: an image comes in the call, a video is
   fetched by Meta from the address given.
5. **The token never reaches the agent**: it travels in the `Authorization` header, never in a URL
   the plugin builds; every answer loses its `paging.next` / `paging.previous` links (Meta writes
   the token into them) and is scrubbed of the token's value.

## 8. Out of scope

Lifetime budgets; deleting or archiving; editing an ad set's targeting or an ad's creative once
created; targeting by interests, behaviours or places finer than a country; lookalike and website
audiences, removing a member and deleting an audience; creating pixels, and the Conversions API; the ad account's spend caps;
dynamic creatives and catalog ads; WhatsApp; OAuth (Facebook Login), which would need Meta's App
Review of a Vaubaan app.

## 9. Open points

- **Preset budgets are provisional**, as for every service.
- **The ceilings are list metadata** (`["50"]`): the account page does not say their unit; the
  connect guide and the refusal do.

## 10. Decisions

- **P975, decided by the owner on 2026-12-25** — a campaign is launched by one act,
  `launch_campaign`, under `activate`, that activates the campaign, its ad sets and its ads: one
  yes for the whole campaign. `activate` keeps activating one object.
- **P976, decided by the owner on 2026-12-26** — Pages and Instagram accounts are resources a
  mission picks (§3.2); imports have their own action and daily limit, images in capped base64 and
  videos by an address Meta fetches, never the gateway; audiences have their own read action. ADR
  [a-meta-page-is-a-resource-the-mission-picks](../decisions/a-meta-page-is-a-resource-the-mission-picks.md).
