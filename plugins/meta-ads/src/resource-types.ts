/**
 * The resource tree of the `meta-ads` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * One account is one system user token of a business: the root, on which the gateway lists
 * the ad accounts the mission holds. The ad accounts assigned to the system user are under it,
 * listed by discovery; campaigns, ad sets and ads live inside an ad account and are never
 * sorted apart. The type keeps the 5.x level's id, `account`, in the word "ad account".
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

/** The root: the business of the system user the token belongs to. */
export const BUSINESS_TYPE = 'business';
/** An ad account, under the business (the 5.x level's id). */
export const AD_ACCOUNT_TYPE = 'account';

export const metaAdsResourceTypes: readonly ResourceType[] = [
  {
    id: BUSINESS_TYPE,
    word: { one: 'business', other: 'businesses' },
    narrative:
      'The business whose system user the token belongs to. Listing its ad accounts is answered by the gateway from what it discovered: no ad account outside the mission is named, and nothing is read at Meta.',
  },
  {
    id: AD_ACCOUNT_TYPE,
    example: 'client-*',
    word: { one: 'ad account', other: 'ad accounts' },
    parent: BUSINESS_TYPE,
    narrative:
      "One ad account: its campaigns, ad sets, ads and results. Pausing stops spend; changing a budget or a bid commits money up to the ceiling the account's users set; creating a campaign leaves it paused; activating starts spending at once, publicly, and money spent is not refunded.",
  },
];
