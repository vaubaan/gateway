/**
 * Representative calls of every tool (`ServicePlugin.examples`) : what the
 * plugin's tests run through the kit and the site splits to show worked
 * calls. At least one per tool.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';

/** The business, the root SDK 6 discovery lists first (known by its system user's id). */
export const EXAMPLE_BUSINESS: Resource = {
  service: SERVICE_ID,
  ref: '61550000000001',
  type: 'business',
  displayName: 'Acme',
};

/** An ad account whose owner set its ceilings : 50 EUR a day, 2 EUR a bid. */
export const EXAMPLE_ACCOUNT: Resource = {
  service: SERVICE_ID,
  ref: '1234567890',
  type: 'account',
  parent: '61550000000001',
  displayName: 'Acme EU',
  metadata: { currency: 'EUR', max_daily_budget: ['50'], max_bid: ['2'] },
};

/** A Page the system user may advertise for, under the business. */
export const EXAMPLE_PAGE: Resource = {
  service: SERVICE_ID,
  ref: '104000000000001',
  type: 'page',
  parent: '61550000000001',
  displayName: 'Acme',
};

/** The Instagram account linked to that Page. */
export const EXAMPLE_INSTAGRAM: Resource = {
  service: SERVICE_ID,
  ref: '17841400000000001',
  type: 'instagram-account',
  parent: '61550000000001',
  displayName: 'acme.eu',
};

/** The first bytes of a JPEG file, in base64: what `upload_image` takes. */
export const EXAMPLE_JPEG = '/9j/4AAQSkZJRgABAQAAAQ==';

const A = '1234567890';
const CAMPAIGN = '120200000000000001';
const ADSET = '120200000000000002';
const HASH = '0123456789abcdef0123456789abcdef';
const OTHER_HASH = 'fedcba9876543210fedcba9876543210';
const VIDEO = '1060000000000001';
const AUDIENCE = '23850000000000001';
/** Meta's own worked example: SHA-256 of mary@example.com. */
const MEMBER = 'f1904cf1a9d73a55fa5de0ac823c4403ded71afd4c3248d00bdcd0866552bb79';
const OTHER_MEMBER = '0f2b7a8e9c4d3b1a6e5f8d7c9b0a1e2f3d4c5b6a7980e1f2d3c4b5a69788e7d6';

export const metaAdsExamples: ToolSamples = samplesOn(
  [EXAMPLE_BUSINESS, EXAMPLE_ACCOUNT, EXAMPLE_PAGE, EXAMPLE_INSTAGRAM],
  {
    [TOOL.listAdAccounts]: [{ args: {} }],
    [TOOL.listCampaigns]: [
      { args: { ad_account: '1234567890' } },
      { args: { ad_account: 'act_1234567890', limit: 10 } },
    ],
    [TOOL.getCampaign]: [{ args: { ad_account: '1234567890', campaign_id: '120200000000000001' } }],
    [TOOL.listAdSets]: [{ args: { ad_account: '1234567890', campaign_id: '120200000000000001' } }],
    [TOOL.getAdSet]: [{ args: { ad_account: '1234567890', adset_id: '120200000000000002' } }],
    [TOOL.listAds]: [
      { args: { ad_account: '1234567890' } },
      // An ad account no resource of the account carries: refused as one outside the mission.
      { args: { ad_account: '9999999999' }, expectDenied: true },
    ],
    [TOOL.getAd]: [{ args: { ad_account: '1234567890', ad_id: '120200000000000003' } }],
    [TOOL.getInsights]: [
      { args: { ad_account: '1234567890', level: 'campaign', date_preset: 'last_7d' } },
    ],
    [TOOL.pause]: [
      { args: { ad_account: '1234567890', level: 'adset', id: '120200000000000002' } },
    ],
    [TOOL.activate]: [
      { args: { ad_account: '1234567890', level: 'ad', id: '120200000000000003' } },
    ],
    [TOOL.setDailyBudget]: [
      {
        args: {
          ad_account: '1234567890',
          level: 'adset',
          id: '120200000000000002',
          daily_budget: 25.5,
        },
      },
      // Above the account's ceiling of 50 EUR a day : refused whatever the mission accepted.
      {
        args: {
          ad_account: '1234567890',
          level: 'adset',
          id: '120200000000000002',
          daily_budget: 80,
        },
        expectDenied: true,
      },
    ],
    [TOOL.setBid]: [
      { args: { ad_account: '1234567890', adset_id: '120200000000000002', bid_amount: 1.2 } },
    ],
    [TOOL.createCampaign]: [
      { args: { ad_account: '1234567890', name: 'Winter sale', objective: 'OUTCOME_SALES' } },
    ],
    [TOOL.listPages]: [{ args: {} }],
    [TOOL.listInstagramAccounts]: [{ args: {} }],
    [TOOL.listCustomAudiences]: [{ args: { ad_account: A } }],
    [TOOL.createCustomAudience]: [
      {
        args: {
          ad_account: A,
          name: 'Customers 2026',
          description: 'Buyers of the last twelve months',
          customer_file_source: 'USER_PROVIDED_ONLY',
        },
      },
    ],
    [TOOL.addAudienceMembers]: [
      { args: { ad_account: A, audience_id: AUDIENCE, hashes: [MEMBER, OTHER_MEMBER] } },
      // An uppercase hash: refused, never lowercased by the plugin.
      {
        args: { ad_account: A, audience_id: AUDIENCE, hashes: [MEMBER.toUpperCase()] },
        expectDenied: true,
      },
    ],
    [TOOL.listPixels]: [{ args: { ad_account: A } }],
    [TOOL.createAdSet]: [
      {
        args: {
          ad_account: A,
          campaign_id: CAMPAIGN,
          name: 'France, 25-45, retargeting',
          optimization_goal: 'OFFSITE_CONVERSIONS',
          daily_budget: 30,
          countries: ['FR'],
          age_min: 25,
          age_max: 45,
          custom_audiences: ['23850000000000001'],
          publisher_platforms: ['facebook', 'instagram'],
          pixel_id: '880000000000001',
          conversion_event: 'PURCHASE',
        },
      },
      // Above the account's ceiling of 50 EUR a day: refused, like set_daily_budget.
      {
        args: {
          ad_account: A,
          campaign_id: CAMPAIGN,
          name: 'Too much',
          optimization_goal: 'LINK_CLICKS',
          daily_budget: 80,
          countries: ['FR'],
        },
        expectDenied: true,
      },
    ],
    [TOOL.uploadImage]: [
      { args: { ad_account: A, image_base64: EXAMPLE_JPEG, name: 'winter.jpg' } },
    ],
    [TOOL.uploadVideo]: [
      { args: { ad_account: A, file_url: 'https://cdn.example.com/winter.mp4', name: 'Winter' } },
    ],
    [TOOL.getVideo]: [{ args: { ad_account: A, video_id: VIDEO } }],
    [TOOL.createAdCreative]: [
      {
        args: {
          ad_account: A,
          name: 'Winter, single image',
          page_id: '104000000000001',
          instagram_user_id: '17841400000000001',
          format: 'image',
          message: 'Down jackets at -30% until Sunday.',
          link: 'https://shop.example.com/winter',
          headline: 'Winter sale',
          call_to_action: 'SHOP_NOW',
          image_hash: HASH,
        },
      },
      {
        args: {
          ad_account: A,
          name: 'Winter, carousel',
          page_id: '104000000000001',
          format: 'carousel',
          link: 'https://shop.example.com/winter',
          cards: [
            { image_hash: HASH, link: 'https://shop.example.com/jackets', headline: 'Jackets' },
            { image_hash: OTHER_HASH, link: 'https://shop.example.com/boots', headline: 'Boots' },
          ],
        },
      },
      // A Page no resource of the account carries: refused as one outside the mission.
      {
        args: {
          ad_account: A,
          name: 'Elsewhere',
          page_id: '104000000000999',
          format: 'image',
          link: 'https://shop.example.com/winter',
          image_hash: HASH,
        },
        expectDenied: true,
      },
    ],
    [TOOL.createAd]: [
      {
        args: {
          ad_account: A,
          adset_id: ADSET,
          creative_id: '120200000000000004',
          name: 'Winter, single image',
          conversion_domain: 'example.com',
        },
      },
    ],
    [TOOL.launchCampaign]: [{ args: { ad_account: A, campaign_id: CAMPAIGN } }],
  },
);
