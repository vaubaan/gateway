/**
 * The demo data and use cases of the `meta-ads` plugin (SDK 6, `definePluginDemo`; risk model
 * §4.6). The test kit replays each use case on the demo data and counts the calls of a busy
 * day per action; the default limits of `actions.yaml` are sized from them
 * (docs/handbook/services/meta-ads.md, "Use cases and default limits"). Every name is invented.
 * Each ad account carries the discovery facts the reader decides on: its currency and the
 * ceilings its users set.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { AD_ACCOUNT_TYPE, BUSINESS_TYPE, INSTAGRAM_TYPE, PAGE_TYPE } from './parts.ts';

const BUSINESS = '61550000000042';
const SHOP = '2200000000001';
const BRAND = '2200000000002';
const CAMPAIGN = '120200000000000101';
const ADSET = '120200000000000201';
const AD = '120200000000000301';
const PAGE = '104000000000042';
const INSTAGRAM = '17841400000000042';
const AUDIENCE = '23850000000000042';
const PIXEL = '880000000000042';
const VIDEO = '1060000000000042';
const CREATIVE = '120200000000000401';
const JACKETS = '0123456789abcdef0123456789abcdef';
const BOOTS = 'fedcba9876543210fedcba9876543210';
const JPEG = '/9j/4AAQSkZJRgABAQAAAQ==';
/** Invented member hashes (64 lowercase hex), never anyone's email. */
const MEMBER_A = '1'.repeat(64);
const MEMBER_B = '2'.repeat(64);
const LINK = 'https://lumen.example.com/winter';
const facts = { currency: 'EUR', max_daily_budget: ['80'], max_bid: ['3'] };

export const metaAdsDemo = definePluginDemo({
  resources: [
    { type: BUSINESS_TYPE, ref: BUSINESS, name: 'Lumen Outdoor' },
    { type: AD_ACCOUNT_TYPE, ref: SHOP, name: 'Lumen shop', parent: BUSINESS, metadata: facts },
    { type: AD_ACCOUNT_TYPE, ref: BRAND, name: 'Lumen brand', parent: BUSINESS, metadata: facts },
    { type: PAGE_TYPE, ref: PAGE, name: 'Lumen Outdoor', parent: BUSINESS },
    { type: INSTAGRAM_TYPE, ref: INSTAGRAM, name: 'lumen.outdoor', parent: BUSINESS },
  ],
  useCases: [
    {
      id: 'morning-performance-review',
      title: 'Read yesterday’s results by campaign and by ad set',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.listAdAccounts, args: {} },
        {
          tool: TOOL.getInsights,
          args: { ad_account: SHOP, level: 'campaign', date_preset: 'yesterday' },
        },
        {
          tool: TOOL.getInsights,
          args: { ad_account: SHOP, level: 'adset', date_preset: 'yesterday' },
        },
        { tool: TOOL.listCampaigns, args: { ad_account: SHOP } },
        {
          tool: TOOL.getInsights,
          args: { ad_account: BRAND, level: 'campaign', date_preset: 'yesterday' },
        },
      ],
    },
    {
      id: 'dig-into-an-ad-set',
      title: 'Look at one ad set and its ads before deciding',
      runsPerBusyDay: 8,
      calls: [
        { tool: TOOL.getAdSet, args: { ad_account: SHOP, adset_id: ADSET } },
        { tool: TOOL.listAds, args: { ad_account: SHOP } },
        { tool: TOOL.getAd, args: { ad_account: SHOP, ad_id: AD } },
      ],
    },
    {
      id: 'pause-what-spends-badly',
      title: 'Pause an ad set whose cost per sale doubled',
      runsPerBusyDay: 6,
      calls: [
        {
          tool: TOOL.getInsights,
          args: { ad_account: SHOP, level: 'adset', date_preset: 'last_7d' },
        },
        { tool: TOOL.pause, args: { ad_account: SHOP, level: 'adset', id: ADSET } },
      ],
    },
    {
      id: 'shift-budget-to-what-works',
      title: 'Raise the daily budget of the best ad set and trim its bid, within the ceilings',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.getAdSet, args: { ad_account: SHOP, adset_id: ADSET } },
        {
          tool: TOOL.setDailyBudget,
          args: { ad_account: SHOP, level: 'adset', id: ADSET, daily_budget: 45 },
        },
        { tool: TOOL.setBid, args: { ad_account: SHOP, adset_id: ADSET, bid_amount: 1.8 } },
      ],
    },
    {
      id: 'prepare-a-campaign',
      title: 'Create the winter sale campaign, paused, for review',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.createCampaign,
          args: { ad_account: BRAND, name: 'Winter sale', objective: 'OUTCOME_SALES' },
        },
        { tool: TOOL.listCampaigns, args: { ad_account: BRAND } },
        { tool: TOOL.getCampaign, args: { ad_account: BRAND, campaign_id: CAMPAIGN } },
      ],
    },
    {
      id: 'prepare-a-whole-campaign',
      title:
        'Prepare the winter sale end to end, paused: audiences, pixel, images, a video, two ad sets, two creatives, two ads',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listPages, args: {} },
        { tool: TOOL.listInstagramAccounts, args: {} },
        { tool: TOOL.listCustomAudiences, args: { ad_account: BRAND } },
        { tool: TOOL.listPixels, args: { ad_account: BRAND } },
        {
          tool: TOOL.createCampaign,
          args: { ad_account: BRAND, name: 'Winter sale', objective: 'OUTCOME_SALES' },
        },
        {
          tool: TOOL.uploadImage,
          args: { ad_account: BRAND, image_base64: JPEG, name: 'jackets.jpg' },
        },
        {
          tool: TOOL.uploadImage,
          args: { ad_account: BRAND, image_base64: JPEG, name: 'boots.jpg' },
        },
        {
          tool: TOOL.uploadVideo,
          args: { ad_account: BRAND, file_url: 'https://cdn.example.com/winter.mp4' },
        },
        { tool: TOOL.getVideo, args: { ad_account: BRAND, video_id: VIDEO } },
        { tool: TOOL.getVideo, args: { ad_account: BRAND, video_id: VIDEO } },
        {
          tool: TOOL.createAdSet,
          args: {
            ad_account: BRAND,
            campaign_id: CAMPAIGN,
            name: 'Retargeting',
            optimization_goal: 'OFFSITE_CONVERSIONS',
            daily_budget: 40,
            countries: ['FR', 'BE'],
            custom_audiences: [AUDIENCE],
            pixel_id: PIXEL,
            conversion_event: 'PURCHASE',
          },
        },
        {
          tool: TOOL.createAdSet,
          args: {
            ad_account: BRAND,
            campaign_id: CAMPAIGN,
            name: 'Prospecting',
            optimization_goal: 'OFFSITE_CONVERSIONS',
            daily_budget: 30,
            countries: ['FR', 'BE'],
            age_min: 25,
            age_max: 54,
            excluded_custom_audiences: [AUDIENCE],
            pixel_id: PIXEL,
            conversion_event: 'PURCHASE',
          },
        },
        {
          tool: TOOL.createAdCreative,
          args: {
            ad_account: BRAND,
            name: 'Winter video',
            page_id: PAGE,
            instagram_user_id: INSTAGRAM,
            format: 'video',
            link: LINK,
            message: 'Everything for the cold, at -30%.',
            video_id: VIDEO,
            image_hash: JACKETS,
            call_to_action: 'SHOP_NOW',
          },
        },
        {
          tool: TOOL.createAdCreative,
          args: {
            ad_account: BRAND,
            name: 'Winter carousel',
            page_id: PAGE,
            instagram_user_id: INSTAGRAM,
            format: 'carousel',
            link: LINK,
            cards: [
              { image_hash: JACKETS, link: `${LINK}/jackets`, headline: 'Jackets' },
              { image_hash: BOOTS, link: `${LINK}/boots`, headline: 'Boots' },
            ],
          },
        },
        {
          tool: TOOL.createAd,
          args: { ad_account: BRAND, adset_id: ADSET, creative_id: CREATIVE, name: 'Video' },
        },
        {
          tool: TOOL.createAd,
          args: { ad_account: BRAND, adset_id: ADSET, creative_id: CREATIVE, name: 'Carousel' },
        },
      ],
    },
    {
      id: 'launch-a-reviewed-campaign',
      title: 'Launch a campaign a person reviewed, with its ad sets and ads',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.listAdSets, args: { ad_account: BRAND, campaign_id: CAMPAIGN } },
        { tool: TOOL.launchCampaign, args: { ad_account: BRAND, campaign_id: CAMPAIGN } },
      ],
    },
    {
      id: 'build-a-customer-list-audience',
      title: 'Build an audience of a list of buyers from their hashed emails',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.createCustomAudience,
          args: {
            ad_account: SHOP,
            name: 'Buyers 2026',
            description: 'Shop buyers of the last twelve months',
            customer_file_source: 'USER_PROVIDED_ONLY',
          },
        },
        {
          tool: TOOL.addAudienceMembers,
          args: { ad_account: SHOP, audience_id: AUDIENCE, hashes: [MEMBER_A, MEMBER_B] },
        },
      ],
    },
    {
      id: 'top-up-a-customer-list-audience',
      title: 'Add the day’s new buyers to an audience built before',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.addAudienceMembers,
          args: { ad_account: SHOP, audience_id: AUDIENCE, hashes: [MEMBER_B] },
        },
      ],
    },
    {
      id: 'switch-one-ad-back-on',
      title: 'Switch back on one ad paused the day before',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getAd, args: { ad_account: SHOP, ad_id: AD } },
        { tool: TOOL.activate, args: { ad_account: SHOP, level: 'ad', id: AD } },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default metaAdsDemo;
