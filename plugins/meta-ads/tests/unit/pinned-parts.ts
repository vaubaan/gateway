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
  // 3.0.0, whole campaigns (spec meta-ads §5): written by hand from actions.yaml.
  meta_ads__list_pages: [[['business', '61550000000001', 'meta-ads.read-pages']]],
  meta_ads__list_instagram_accounts: [[['business', '61550000000001', 'meta-ads.read-pages']]],
  meta_ads__list_custom_audiences: [[['account', '1234567890', 'meta-ads.read-audiences']]],
  // 3.1.0, customer-list audiences (spec meta-ads §5): written by hand from actions.yaml.
  meta_ads__create_custom_audience: [[['account', '1234567890', 'meta-ads.create-audience']]],
  meta_ads__add_audience_members: [
    [['account', '1234567890', 'meta-ads.add-audience-members']],
    null,
  ],
  meta_ads__list_pixels: [[['account', '1234567890', 'meta-ads.read-ads']]],
  meta_ads__create_ad_set: [[['account', '1234567890', 'meta-ads.create-paused']], null],
  meta_ads__upload_image: [[['account', '1234567890', 'meta-ads.upload-media']]],
  meta_ads__upload_video: [[['account', '1234567890', 'meta-ads.upload-media']]],
  meta_ads__get_video: [[['account', '1234567890', 'meta-ads.read-ads']]],
  meta_ads__create_ad_creative: [
    [
      ['account', '1234567890', 'meta-ads.create-paused'],
      ['page', '104000000000001', 'meta-ads.advertise-as-page'],
      ['instagram-account', '17841400000000001', 'meta-ads.advertise-as-instagram'],
    ],
    [
      ['account', '1234567890', 'meta-ads.create-paused'],
      ['page', '104000000000001', 'meta-ads.advertise-as-page'],
    ],
    null,
  ],
  meta_ads__create_ad: [[['account', '1234567890', 'meta-ads.create-paused']]],
  meta_ads__launch_campaign: [[['account', '1234567890', 'meta-ads.activate']]],
};
