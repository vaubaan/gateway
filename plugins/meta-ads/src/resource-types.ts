/**
 * The resource tree of the `meta-ads` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * One account is one system user token of a business: the root, on which the gateway lists
 * the ad accounts, Pages and Instagram accounts the mission holds. The ad accounts, Pages and
 * Instagram accounts the system user reaches are under it, listed by discovery; campaigns, ad
 * sets, ads, creatives and media live inside an ad account and are never sorted apart. The
 * ad account type's id is `account`, its word "ad account". A Page and an Instagram account
 * are resources so that the mission picks whose name an ad speaks in (ADR
 * a-meta-page-is-a-resource-the-mission-picks).
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

/** The root: the business of the system user the token belongs to. */
export const BUSINESS_TYPE = 'business';
/** An ad account, under the business. */
export const AD_ACCOUNT_TYPE = 'account';
/** A Facebook Page the system user may advertise for, under the business. */
export const PAGE_TYPE = 'page';
/** An Instagram account linked to one of those Pages, under the business. */
export const INSTAGRAM_TYPE = 'instagram-account';

export const metaAdsResourceTypes: readonly ResourceType[] = [
  {
    id: BUSINESS_TYPE,
    word: { one: 'business', other: 'businesses' },
    narrative:
      'The business whose system user the token belongs to. Listing its ad accounts, Pages and Instagram accounts is answered by the gateway from what it discovered: none outside the mission is named, and nothing is read at Meta.',
  },
  {
    id: AD_ACCOUNT_TYPE,
    example: 'client-*',
    word: { one: 'ad account', other: 'ad accounts' },
    parent: BUSINESS_TYPE,
    narrative:
      "One ad account: its campaigns, ad sets, ads, creatives, media and results. Pausing stops spend; a budget or a bid commits money up to the ceiling the account's users set; everything is created paused; activating or launching starts spending at once, publicly, and money spent is not refunded.",
    // The two ceilings its owner sets (`CEILINGS`), as the account page names them.
    ownerLists: [
      {
        key: 'max_daily_budget',
        label: 'Max daily budget per ad set',
        help: 'One amount in {currency}, digits with at most two decimals (80 is 80 {currency} a day): the most a campaign or an ad set of this ad account may be given a day. Empty refuses every budget.',
        unit: '{currency}',
      },
      {
        key: 'max_bid',
        label: 'Max bid',
        help: 'One amount in {currency}, digits with at most two decimals (2 is 2 {currency}): the highest bid an ad set of this ad account may be given. Empty refuses every bid.',
        unit: '{currency}',
      },
    ],
  },
  {
    id: PAGE_TYPE,
    word: { one: 'page', other: 'pages' },
    parent: BUSINESS_TYPE,
    narrative:
      'A Facebook Page an ad shows under. Building a creative under it is its one action: the ad speaks in its name once launched, so a mission advertises only for the Pages it picks.',
  },
  {
    id: INSTAGRAM_TYPE,
    word: { one: 'instagram account', other: 'instagram accounts' },
    parent: BUSINESS_TYPE,
    narrative:
      'An Instagram professional account linked to a Page. A creative shown on Instagram speaks in its name once launched, so a mission advertises only as the Instagram accounts it picks.',
  },
];
