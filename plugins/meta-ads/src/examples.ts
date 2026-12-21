/**
 * Representative calls of every tool (`ServicePlugin.examples`) : what the
 * plugin's tests run through the kit and the site classifies to show worked
 * calls. At least one per tool, none landing on the fallback.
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
  env: 'prod',
  displayName: 'Acme EU',
  metadata: { currency: 'EUR', max_daily_budget: ['50'], max_bid: ['2'] },
};

export const metaAdsExamples: ToolSamples = samplesOn([EXAMPLE_BUSINESS, EXAMPLE_ACCOUNT], {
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
  [TOOL.pause]: [{ args: { ad_account: '1234567890', level: 'adset', id: '120200000000000002' } }],
  [TOOL.activate]: [{ args: { ad_account: '1234567890', level: 'ad', id: '120200000000000003' } }],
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
});
