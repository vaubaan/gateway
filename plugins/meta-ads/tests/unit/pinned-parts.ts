/**
 * The exact parts of every sample of meta-ads's examples, in the order parts() gives them; `null`
 * for a sample the plugin declines (`expectDenied`). Generated once from the 5.x classifier
 * before its removal (lot 7, step 17b, option A, Refacto 2026-12-23), then read against
 * actions.yaml: the regression test of parts() once classify is gone. A change here is a
 * change of what a call needs, said in its commit.
 */
export const PINNED_PARTS: Readonly<
  Record<
    string,
    readonly (readonly (readonly [type: string, resource: string, action: string])[] | null)[]
  >
> = {
  meta_ads__list_ad_accounts: [[['business', '61550000000001', 'meta-ads.read-ad-accounts']]],
  meta_ads__list_campaigns: [
    [['account', '1234567890', 'meta-ads.read-ads']],
    [['account', '1234567890', 'meta-ads.read-ads']],
  ],
  meta_ads__get_campaign: [[['account', '1234567890', 'meta-ads.read-ads']]],
  meta_ads__list_ad_sets: [[['account', '1234567890', 'meta-ads.read-ads']]],
  meta_ads__get_ad_set: [[['account', '1234567890', 'meta-ads.read-ads']]],
  meta_ads__list_ads: [[['account', '1234567890', 'meta-ads.read-ads']], null],
  meta_ads__get_ad: [[['account', '1234567890', 'meta-ads.read-ads']]],
  meta_ads__get_insights: [[['account', '1234567890', 'meta-ads.read-ads']]],
  meta_ads__pause: [[['account', '1234567890', 'meta-ads.pause']]],
  meta_ads__activate: [[['account', '1234567890', 'meta-ads.activate']]],
  meta_ads__set_daily_budget: [[['account', '1234567890', 'meta-ads.budget-write']], null],
  meta_ads__set_bid: [[['account', '1234567890', 'meta-ads.budget-write']]],
  meta_ads__create_campaign: [[['account', '1234567890', 'meta-ads.create-paused']]],
};
