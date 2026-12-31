---
title: Meta Ads plugin
tracks:
  - plugins/meta-ads/src/
  - plugins/meta-ads/README.md
last_reviewed: 2026-12-31
---

# Meta Ads plugin — handbook

`@vaubaan/plugin-meta-ads`: the Marketing API (Graph API v27.0) with a pasted System User token. The
model and its reasons are product rules: spec [`meta-ads.md`](../../spec/meta-ads.md).

<!-- resource-tree:begin -->

## Resource tree

Generated from `src/resource-types.ts` and `src/actions.yaml` by `npx tsx apps/website/scripts/resource-trees.ts`; do not edit. Each line is a resource type; ▸ marks the actions on its resources, which the rights of its labels name (risk model §2, §4).

```text
business  · root, the account itself
│  ▸ List the ad accounts of the mission
│  ▸ List the Pages and Instagram accounts of the mission
├─ ad account  · sorted by rules on name (`client-*`) or by hand
│     ▸ Read campaigns, ad sets, ads and results
│     ▸ Pause a campaign, an ad set or an ad
│     ▸ Change a daily budget or a bid, within the ceiling
│     ▸ List the custom audiences
│     ▸ Create customer-list audiences
│     ▸ Add members to an audience, as hashed emails
│     ▸ Create paused campaigns, ad sets, creatives and ads
│     ▸ Import images and videos
│     ▸ Activate or launch a campaign, an ad set or an ad
├─ page  · sorted by rules or by hand
│     ▸ Build ads under this Page
└─ instagram account  · sorted by rules or by hand
      ▸ Build ads as this Instagram account
```

<!-- resource-tree:end -->

## Start here

- [`src/money.ts`](../../../plugins/meta-ads/src/money.ts) — Meta's currency offsets, the ceilings,
  major ↔ minor units.
- [`src/call.ts`](../../../plugins/meta-ads/src/call.ts) — `readCall`, the one reader: account,
  ids, the ceiling check, the slices `parts` reads its actions from, the request and the object
  to check first.
- [`src/execute.ts`](../../../plugins/meta-ads/src/execute.ts) — the ownership checks (by
  `account_id`, and in the ad account's own lists for pixels, images and videos), the launch,
  `withholdToken`, the 190 → 401 mapping, discovery of ad accounts, Pages and Instagram accounts.
- [`src/parts.ts`](../../../plugins/meta-ads/src/parts.ts) — the parts of a call, from the
  slices of `readCall`; [`src/actions.yaml`](../../../plugins/meta-ads/src/actions.yaml) and
  [`src/resource-types.ts`](../../../plugins/meta-ads/src/resource-types.ts) declare what they name.

## The ceilings

Each ad account resource carries two metadata lists, **empty at discovery**, that the owner fills
on the account page, with Settings on the ad account's line in its label's card. The ad account type declares them as
`ownerLists` (SDK 6.2.0): the page names them "Max daily budget per ad set" and "Max bid", says
their unit (the account's currency) and role in the form, and shows them on the row ("… 80 EUR",
"not set"). A gateway before SDK 6.2.0 shows the bare keys:

| Key                | Format   | Meaning                                                              |
| ------------------ | -------- | -------------------------------------------------------------------- |
| `max_daily_budget` | `["50"]` | 50 per day, in **major units of the ad account's currency** (EUR, …) |
| `max_bid`          | `["2"]`  | 2 per bid, in major units of the ad account's currency               |

One value, digits with at most two decimals. An empty, malformed or multi-value list counts as no
ceiling: every budget (or bid) change on that account is refused. An amount above the ceiling is
refused by the split, whatever the mission accepted, with one sentence for an amount above
the ceiling, an empty ceiling and an unknown currency: `daily_budget: 80 is not within the
max_daily_budget ceiling of the ad account you named; its owner sets each ceiling on the gateway's
Meta Ads account page, with Settings on the ad account's line in its label's card …, …; the next call reads it`. No refresh
is needed: the store merges the owner's values over the discovered ones on every read. It repeats the amount given and states no fact of the account (ref, ceiling, currency,
whether one is set): `parts` reads every ad account of the business, the mission's and the
others (handbook plugin-sdk-6-porting).

## Invariants

- **Amounts are major units**: `25.5` on a EUR account is sent as `daily_budget=2550`; on a JPY
  account (offset 1) `2550` is sent as `2550`. A currency outside Meta's table is refused.
- **Ownership before action**: a campaign, ad set, ad, creative or custom audience named by id is
  read (`GET /<id>?fields=account_id`) and the call declined unless it belongs to the named ad
  account. Lists go through `/act_<id>/…`, so they never leave the account.
- **Pixels, images and videos are checked in the ad account's lists**, not by `account_id` (a
  pixel is shared between ad accounts, a video node has no `account_id`): `adspixels` and
  `advideos` paged by 100, at most 10 pages, `adimages?hashes=[…]`.
- **Created paused**: `status` is not an argument of `create_campaign`, `create_ad_set` or
  `create_ad`; the plugin sends `PAUSED`. Activating is `activate` or `launch_campaign`,
  irreversible: spending starts at once.
- **A launch reads before it writes** (`launch_campaign`): the campaign, its ad sets
  (`/<campaign>/adsets`) and its ads (`/<campaign>/ads`), 100 of each at most, else declined. Every
  daily budget and bid is compared in minor units with the ceilings of the moment; one above, a
  lifetime budget, or an empty ceiling with a budget set declines it before any write. Then the
  `PAUSED` ads, the `PAUSED` ad sets, the campaign last. A Meta error midway answers `isError`
  with `activated` (what is now `ACTIVE`) and `spending: false`: the campaign is still paused.
- **A creative names its Page and Instagram account as resources**: `page_id` and
  `instagram_user_id` must be resources given to `readCall` (the account's for `parts`, the
  mission's for `execute`), refused with `unknownResource` otherwise, and read after every other
  argument so that an argument's refusal never depends on the account. Each becomes a part on that
  resource (`advertise-as-page`, `advertise-as-instagram`).
- **Uploads never make the gateway fetch**: `upload_image` sends the base64 the agent gave
  (`bytes`), JPEG or PNG by its first bytes, at most `IMAGE_MAX_BYTES` (8 MB) decoded;
  `upload_video` sends `file_url`, which Meta fetches.
- **`advantage_audience` always sent**: `create_ad_set` sends `targeting_automation:
{advantage_audience: 0|1}`, 0 when left out. Targeting is countries, ages, genders, custom
  audiences and placements; interests and cities are not arguments.
- **Budget sharing always sent**: `create_campaign` sends `is_adset_budget_sharing_enabled` on
  every creation, `0` when the argument is left out or false, `1` when true. The campaign carries
  no budget of its own (the tool takes none), so Meta requires the field.
- **A customer-list audience takes hashes only** (`audiences.ts`, 3.1.0): `create_custom_audience`
  posts `subtype=CUSTOM` with the `customer_file_source` the agent names; `add_audience_members`
  posts `payload={"schema":"EMAIL_SHA256","data":[…]}` to `/<audience>/users`, 1 to 10,000 per call,
  no session (more members, more calls), after the audience's `account_id` was read (`owned`).
  Each member must be 64 lowercase hex: anything else, an uppercase hash included, refuses the
  whole call before Meta, named by its position (`hashes[3]`), never echoed. A Meta error of these
  two tools is cleared of anything shaped like a hash (`withoutHashes`) before it is thrown; the
  host passes a plugin's error text to the agent only and keeps a summary in the audit
  (`upstream-stage.ts`), so no member reaches a log line or an audit entry. The add answer keeps
  Meta's `num_received`, `num_invalid_entries` and `invalid_entry_samples` and adds
  `MEMBERS_DELAY_NOTE` (up to 24 hours before the audience shows them).
- **The token never reaches the agent**: it travels in `Authorization: Bearer`; answers lose
  `paging.next` and `paging.previous` (Meta writes `access_token=` into them; `paging.cursors.after`
  is kept for the next page) and any occurrence of the token's value is replaced.
- Requests are built field by field (form fields); undeclared arguments are refused.
- **A call names its ad account** (SDK 6): every tool but the three root lists (`list_ad_accounts`,
  `list_pages`, `list_instagram_accounts`) requires
  `ad_account`, never deduced, even when one alone is known. A refusal names and counts no ad
  account and sends to `list_ad_accounts`.
- **SDK 6: the business is the root resource.** Discovery lists it first, ref = the system user's
  id (`GET /me`, the one id Meta gives for what the token stands for), then each ad account with
  `type: account` and `parent` = that id. `list_ad_accounts` is the one part on the root, declined
  when discovery listed no root; the ad account type keeps the id `account`, worded "ad account".
  The ceilings stay metadata of the ad account, read by `readCall`. `list_ad_accounts` answers
  each ad account's ref, name, currency and ceilings (no environment). The six actions keep their
  ids; only the fallback `meta-ads.uncategorized-write` drops (`tombe`).
- **Discovery reads one page of 100** assigned ad accounts, and one of 100 Pages: when Meta names
  a next page (`paging.next`), the list is flagged as cut (`truncated`), so nothing past it is
  marked gone. Pages and Instagram accounts are resources under the business (ADR
  a-meta-page-is-a-resource-the-mission-picks); `list_pages` and `list_instagram_accounts` are
  root parts (`read-pages`) answered from the mission's resources.
- **A refused list is named, never swallowed**: when Meta refuses `/me/accounts` or an ad
  account's `instagram_accounts` (a 400 other than 190), discovery keeps the rest and returns the
  type in `unread` with one sentence (`pagesUnread`, `instagramUnread`: Meta's code and message, digit runs of 6
  or more blanked so no id leaks, and what the owner does). The gateway (SDK 6.2.0) shows it on the
  account page beside that type. The same sentences go on the root's `metadata.unread`
  (`{ page, 'instagram-account' }`), which a gateway before 6.2.0 stores too: an empty
  `list_pages` / `list_instagram_accounts` reads it from `ctx.root` and appends it to its `note`.
- **An empty `list_pages` or `list_instagram_accounts` carries a `note`** (`EMPTY_NOTES`): what
  the owner does in Business Settings, refresh, pick the label; and that no id the agent was
  told can be used before. A list with an item carries none.

## Use cases and default limits

The test kit replays the use cases of [`src/demo.ts`](../../../plugins/meta-ads/src/demo.ts) on an invented business with two ad accounts, each with its currency and ceilings, a Page and its Instagram account,
and counts the calls of a busy working day per action (`tests/unit/sdk6.test.ts`): a heavy day,
not an average one, and every action reached by at least one use case. Each default limit is that
day times the headroom of the action's row (risk model §4.6: about twice the day for a harmless
read, tight for an act that cannot be repaired), rounded up to the next number of 1, 2, 3, 4, 5, 6,
8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100…: ×2 in row 1 (harmless), ×1.5 in row 2 (worth a
look), ×1.25 in row 3 (repairable at a price), ×1 in row 4 (cannot be repaired). The templates then
multiply it by 1, 3 or 10 (Careful, Trusting, Autonomous), so a low default stays workable. The
rate ceilings are the 5.x rate limits, unchanged: they protect the service's API, never a user's
right.

Use cases (runs per busy day): read yesterday’s results by campaign and by ad set (4), look at one ad set and its ads before deciding (8), pause an ad set whose cost per sale doubled (6), raise the daily budget of the best ad set and trim its bid, within the ceilings (4), create the winter sale campaign, paused, for review (2), prepare the winter sale end to end, paused: audiences, pixel, images, a video, two ad sets, two creatives, two ads (1), launch a campaign a person reviewed, with its ad sets and ads (2), build an audience of a list of buyers from their hashed emails (1), add the day’s new buyers to an audience built before (1), switch back on one ad paused the day before (1). The demo business also holds one Page and its Instagram account.

| Action                                                                         | Row | Busy day | Default limit |
| ------------------------------------------------------------------------------ | --- | -------- | ------------- |
| List the ad accounts of the mission (`meta-ads.read-ad-accounts`)              | 1   | 4        | 8 per day     |
| List the Pages and Instagram accounts of the mission (`meta-ads.read-pages`)   | 1   | 2        | 4 per day     |
| Read campaigns, ad sets, ads and results (`meta-ads.read-ads`)                 | 1   | 60       | 120 per day   |
| List the custom audiences (`meta-ads.read-audiences`)                          | 1   | 1        | 2 per day     |
| Create customer-list audiences (`meta-ads.create-audience`)                    | 1   | 1        | 2 per day     |
| Add members to an audience, as hashed emails (`meta-ads.add-audience-members`) | 2   | 2        | 3 per day     |
| Pause a campaign, an ad set or an ad (`meta-ads.pause`)                        | 1   | 6        | 12 per day    |
| Change a daily budget or a bid, within the ceiling (`meta-ads.budget-write`)   | 3   | 8        | 10 per day    |
| Create paused campaigns, ad sets, creatives and ads (`meta-ads.create-paused`) | 1   | 9        | 20 per day    |
| Import images and videos (`meta-ads.upload-media`)                             | 1   | 3        | 6 per day     |
| Activate or launch a campaign, an ad set or an ad (`meta-ads.activate`)        | 4   | 3        | 3 per day     |
| Build ads under this Page (`meta-ads.advertise-as-page`)                       | 2   | 2        | 3 per day     |
| Build ads as this Instagram account (`meta-ads.advertise-as-instagram`)        | 2   | 2        | 3 per day     |

## Traps

- **Since v23 a new ad set must say `advantage_audience`** (0 or 1) in `targeting_automation`
  when its targeting narrows age, gender or audiences; v26 makes it an error for housing,
  employment and financial campaigns. The plugin always sends it.
- **`instagram_actor_id` is gone since v22**: the creative names `instagram_user_id` inside
  `object_story_spec`. Not yet seen on a real account (2026-12-25): check the first real creative
  with `validate_only` (Debug).
- **A new ad goes to review** (`PENDING_REVIEW`) and comes back to `PAUSED`; a launch may
  activate an ad still in review, which shows once approved.
- **A video is processed asynchronously**: `upload_video` answers an id at once; a creative
  fails at Meta until `status.video_status` is `ready` (`get_video`).
- **Pages come from `/me/accounts`** with `tasks`: only Pages with `ADVERTISE` become resources.
  A token without the Page permissions answers 400 (code 200 or 10) there: discovery keeps the ad
  accounts, lists no Page and names the refusal (`unread`). A 403 there is an
  `UpstreamAuthError` and fails the whole discovery. A 190 there is still an expired token. That a system user's token lists
  its assigned Pages there is read from Meta's docs, not yet seen on a real account (2026-12-25).
  First real case, dalae 2026-12-26 (cloud project, read-only): 3.0.1 active, token replaced
  11:03 UTC, refresh at 14:12 UTC `ok`, count 2, no Page and no Instagram account; 3.0.1 kept
  no trace of whether Meta answered an empty list or refused it. 3.0.2 names a refusal.
- **Instagram accounts come from each ad account's `instagram_accounts` edge** (`id,username`),
  deduplicated; a refusal there (400) lists none for that ad account and is named once (`unread`). Never from the Page's
  `instagram_business_account`: that is an Instagram user node, which needs `instagram_basic`, a
  permission the "Create & manage ads with Marketing API" use case does not offer (operator's screen,
  2026-12-26; reference IG User). An Instagram account shows once it is added to an ad account in
  Business Settings (select it › Add assets › the ad accounts). Read 2026-12-26 on
  developers.facebook.com (_fallback: no Context7_), not yet seen on a real account.

- **Meta's own pages disagree on the schema of hashed emails**: the custom-audiences guide sends
  `EMAIL_SHA256` in its add and remove examples and `EMAIL` in its field list and replace examples
  (https://developers.facebook.com/docs/marketing-api/audiences/guides/custom-audiences, read
  2026-12-31). The plugin sends `EMAIL_SHA256`, not verified live; a Meta refusal naming the schema
  says so to the agent, so the first live call tells which one holds.
- **The Custom Audience terms** are accepted per ad account at
  `https://business.facebook.com/ads/manage/customaudiences/tos/?act=<ad account id>`
  (https://developers.facebook.com/docs/marketing-api/audiences/reference/custom-audience-terms-of-service);
  until then Meta refuses a creation or an add with code 200, subcode 1870090, which the plugin
  answers with that link. A flagged audience (subcode 1713230) blocks member changes. Both per
  Meta docs, not verified live. Meta caps an ad account at 500 custom audiences.
- **An invalid or expired token is a 400 with `code: 190`**, not a 401: `request` rethrows it as
  `UpstreamAuthError(401)` so the host marks the account expired.
- **The app must be Live to build a creative**: in Development mode Meta refuses
  `create_ad_creative` with error 1885183 ("Ads creative post was created by an app that is in
  development mode", [error reference](https://developers.facebook.com/docs/marketing-api/error-reference/)),
  even paused; an image upload passes. `request` appends `APP_IN_DEVELOPMENT_HINT` to that refusal.
  The guide asks for the app mode toggle
  ([App Modes](https://developers.facebook.com/docs/development/build-and-test/app-modes)); what
  the dashboard asks first (a privacy policy address) is not verified in Meta's docs. Seen on dalae
  2026-12-26.
- If the person's app requires **App Secret Proof** (app settings), every call is refused: the
  plugin does not hold the app secret. Turn the setting off for that app.
- A token generated with an expiry (60 days) stops then; the guide asks for "Never".
- Graph versions expire about two years after release: `GRAPH_VERSION` in `identity.ts` moves with
  a plugin release.
- A budget on a campaign (Advantage campaign budget) and on its ad sets are exclusive at Meta: a
  change on the wrong level is Meta's 400, passed to the agent.
- **Since Graph API v24, a campaign without a campaign budget must say whether its ad sets share
  their budget**: without `is_adset_budget_sharing_enabled` Meta answers 400, code 100, subcode
  4834011, "Must specify True or False in is_adset_budget_sharing_enabled field" (every
  `create_campaign` failed so before 1.0.2). Sharing cannot be turned on once the campaign runs,
  only off; with a campaign budget it is Meta's error 4834002.
- **Form booleans**: Meta's campaign reference sends `is_adset_budget_sharing_enabled=0`, its
  budget sharing guide `"True"`; the plugin sends `0` / `1`, the reference's spelling.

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
  "Manage campaigns", the Pages the ads show under with the task "Advertise" **and the app with
  "Manage app"**, then a token: Select app › Token expiration "Never" › `ads_read`,
  `ads_management`, `pages_show_list`, `pages_read_engagement`, `pages_manage_ads`. Each Instagram
  account is added to the ad accounts that advertise as it (Business Settings › Instagram accounts ›
  Add assets). No Meta App Review: standard access suffices for an app managing its own business's
  assets. A token made before 3.0.0 must be generated again with the three Page permissions.
- Whole-campaign sources, read 2026-12-25 on developers.facebook.com (_fallback: no Context7 in
  this conversation_): Ad Account › Ad Sets (`/docs/marketing-api/reference/ad-account/adsets/`:
  status ACTIVE or PAUSED at creation, `promoted_object` `pixel_id` + `custom_event_type`), Ad
  Images (`bytes` base64 → `hash`), Ad Videos (`file_url`, chunked phases), Ad Creatives and Ad
  Creative (`object_story_spec`, `link_data.child_attachments`, `video_data`), Ads (PAUSED,
  `PENDING_REVIEW`, `conversion_domain`), Promote Pages (`pages_show_list`, `pages_manage_ads`),
  Instagram Accounts, Advantage+ Audience and the 2025-06-13 blog post on its v23 behaviour, the
  v22 changelog (`instagram_user_id`), the FB video ads guide (`status.video_status`).
- Sources, read 2026-12-18 on developers.facebook.com (_fallback: Context7 missing — check by hand
  at the next refresh_): System users overview (the business must own an app, same business as the
  system user), Install apps and generate tokens (the guide's `docsUrl`), Managed Partner Ads ›
  Assign permissions to system user ("Apps" › "Manage App") and › Generate access token for system
  user ("Select your app from the drop-down menu"), Marketing API › Authorization (standard access
  for one's own ad accounts).
- The owner labels each ad account and fills its two ceilings in the gateway.
- Budget sharing sources, read 2026-12-19 on developers.facebook.com (_fallback: the context7
  plugin is not in this conversation's missions; account requested_): Marketing API › Reference ›
  Ad Account › Campaigns (`/docs/marketing-api/reference/ad-account/campaigns/`: the
  `is_adset_budget_sharing_enabled=0` example, `execution_options` `validate_only`) and Bidding ›
  Ad set budget sharing (`/documentation/ads-commerce/marketing-api/bidding/guides/adset-budget-sharing`:
  required since v24.0 without a campaign budget, 20%, error 4834011).

## Debug

- **Check a creation without creating anything**: Meta runs the validation and changes nothing
  when the call carries `execution_options=["validate_only"]` (campaign reference); it answers
  `{"success": true}` when it would accept the creation. The plugin never sends it (not an
  argument); by hand, with the person's token:

  ```sh
  curl -X POST "https://graph.facebook.com/v27.0/act_<id>/campaigns" \
    -H "Authorization: Bearer <token>" \
    -F name=check -F objective=OUTCOME_TRAFFIC -F status=PAUSED \
    -F 'special_ad_categories=[]' -F is_adset_budget_sharing_enabled=0 \
    -F 'execution_options=["validate_only"]'
  ```

- `… is not within the max_daily_budget ceiling …` → on the ad account's page, check the ceiling is
  set (`["50"]`, your amount) and high enough, and the currency read (refresh the account's
  resources); the mission cannot go higher than the ceiling.
- `X does not belong to ad account Y` → the id is of another ad account; name that account (it must
  be in the mission).
