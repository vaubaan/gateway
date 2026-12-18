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
import { AD_ACCOUNT_TYPE, BUSINESS_TYPE } from './parts.ts';

const BUSINESS = '61550000000042';
const SHOP = '2200000000001';
const BRAND = '2200000000002';
const CAMPAIGN = '120200000000000101';
const ADSET = '120200000000000201';
const AD = '120200000000000301';
const facts = { currency: 'EUR', max_daily_budget: ['80'], max_bid: ['3'] };

export const metaAdsDemo = definePluginDemo({
  resources: [
    { type: BUSINESS_TYPE, ref: BUSINESS, name: 'Lumen Outdoor' },
    { type: AD_ACCOUNT_TYPE, ref: SHOP, name: 'Lumen shop', parent: BUSINESS, metadata: facts },
    { type: AD_ACCOUNT_TYPE, ref: BRAND, name: 'Lumen brand', parent: BUSINESS, metadata: facts },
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
      id: 'launch-a-reviewed-campaign',
      title: 'Switch on a campaign a person reviewed',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.listAdSets, args: { ad_account: BRAND, campaign_id: CAMPAIGN } },
        { tool: TOOL.activate, args: { ad_account: BRAND, level: 'campaign', id: CAMPAIGN } },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default metaAdsDemo;
