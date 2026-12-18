/**
 * MCP tools of the `meta-ads` service : the Marketing API, read and steer.
 *
 * Spec     : docs/spec/meta-ads.md.
 * Handbook : docs/handbook/services/meta-ads.md.
 *
 * Every tool but `list_ad_accounts` takes `ad_account`, required, the numeric id of a
 * mission ad account (no `act_`) : it is never deduced, even when the mission holds one. Amounts are in major
 * units of the account's currency (`25.5` is 25.50 EUR on a EUR account).
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';

const account = {
  ad_account: {
    type: 'string',
    description:
      'Numeric id of an ad account of the mission, without act_ (required, even when it holds one).',
  },
};

const page = {
  limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Page size (1 to 100).' },
  after: { type: 'string', description: 'The paging.cursors.after of the previous page.' },
};

const level = {
  type: 'string',
  enum: ['campaign', 'adset', 'ad'],
  description: 'What the id names: a campaign, an ad set or an ad.',
};

function tool(
  name: string,
  description: string,
  properties: Readonly<Record<string, unknown>>,
  required: readonly string[] = [],
): McpToolDeclaration {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties: { ...account, ...properties },
      ...(name === TOOL.listAdAccounts
        ? required.length > 0
          ? { required: [...required] }
          : {}
        : { required: ['ad_account', ...required] }),
    },
  };
}

export const metaAdsTools: readonly McpToolDeclaration[] = [
  tool(
    TOOL.listAdAccounts,
    'List the ad accounts of the mission: name, currency, status, amount spent and the budget ceilings the owner set.',
    {},
  ),
  tool(TOOL.listCampaigns, 'List the campaigns of an ad account.', page),
  tool(
    TOOL.getCampaign,
    'Read a campaign: status, objective, budgets.',
    { campaign_id: { type: 'string' } },
    ['campaign_id'],
  ),
  tool(TOOL.listAdSets, 'List the ad sets of an ad account, or of one of its campaigns.', {
    ...page,
    campaign_id: { type: 'string', description: 'Only the ad sets of this campaign.' },
  }),
  tool(
    TOOL.getAdSet,
    'Read an ad set: status, budget, bid, schedule.',
    { adset_id: { type: 'string' } },
    ['adset_id'],
  ),
  tool(TOOL.listAds, 'List the ads of an ad account, or of one of its ad sets.', {
    ...page,
    adset_id: { type: 'string', description: 'Only the ads of this ad set.' },
  }),
  tool(TOOL.getAd, 'Read an ad: status and creative id.', { ad_id: { type: 'string' } }, ['ad_id']),
  tool(
    TOOL.getInsights,
    'Read spend and results of an ad account over a period, per account, campaign, ad set or ad.',
    {
      level: { type: 'string', enum: ['account', 'campaign', 'adset', 'ad'] },
      date_preset: {
        type: 'string',
        enum: [
          'today',
          'yesterday',
          'last_7d',
          'last_14d',
          'last_30d',
          'this_month',
          'last_month',
          'maximum',
        ],
      },
    },
  ),
  tool(
    TOOL.pause,
    'Pause a campaign, an ad set or an ad: it stops spending and showing.',
    { level, id: { type: 'string', description: 'Id of the campaign, ad set or ad.' } },
    ['level', 'id'],
  ),
  tool(
    TOOL.activate,
    'Activate a campaign, an ad set or an ad: it starts spending its budget.',
    { level, id: { type: 'string', description: 'Id of the campaign, ad set or ad.' } },
    ['level', 'id'],
  ),
  tool(
    TOOL.setDailyBudget,
    "Set the daily budget of a campaign or an ad set, in major units of the account's currency, up to the account's ceiling.",
    {
      level: { type: 'string', enum: ['campaign', 'adset'] },
      id: { type: 'string', description: 'Id of the campaign or ad set.' },
      daily_budget: {
        type: 'number',
        description: 'The new daily budget, for example 25.5 for 25.50.',
      },
    },
    ['level', 'id', 'daily_budget'],
  ),
  tool(
    TOOL.setBid,
    "Set the bid of an ad set, in major units of the account's currency, up to the account's ceiling.",
    {
      adset_id: { type: 'string' },
      bid_amount: { type: 'number', description: 'The new bid, for example 1.2 for 1.20.' },
    },
    ['adset_id', 'bid_amount'],
  ),
  tool(
    TOOL.createCampaign,
    'Create a campaign, always paused: nothing spends until it is activated.',
    {
      name: { type: 'string' },
      objective: {
        type: 'string',
        enum: [
          'OUTCOME_AWARENESS',
          'OUTCOME_TRAFFIC',
          'OUTCOME_ENGAGEMENT',
          'OUTCOME_LEADS',
          'OUTCOME_APP_PROMOTION',
          'OUTCOME_SALES',
        ],
      },
      special_ad_categories: {
        type: 'array',
        items: {
          type: 'string',
          enum: [
            'CREDIT',
            'EMPLOYMENT',
            'HOUSING',
            'ISSUES_ELECTIONS_POLITICS',
            'ONLINE_GAMBLING_AND_GAMING',
            'FINANCIAL_PRODUCTS_SERVICES',
          ],
        },
        description: 'The special ad categories the ads fall in; none when omitted.',
      },
      is_adset_budget_sharing_enabled: {
        type: 'boolean',
        description:
          "Whether Meta may move up to 20% of an ad set's daily budget to the campaign's other ad sets. Off when omitted; it cannot be turned on later.",
      },
    },
    ['name', 'objective'],
  ),
];

/** What each tool does, in a few words a person reads at a glance. Never part of `tools/list`. */
export const metaAdsToolTitles: Readonly<Record<string, string>> = {
  [TOOL.listAdAccounts]: 'List ad accounts',
  [TOOL.listCampaigns]: 'List campaigns',
  [TOOL.getCampaign]: 'Read a campaign',
  [TOOL.listAdSets]: 'List ad sets',
  [TOOL.getAdSet]: 'Read an ad set',
  [TOOL.listAds]: 'List ads',
  [TOOL.getAd]: 'Read an ad',
  [TOOL.getInsights]: 'Read ad results',
  [TOOL.pause]: 'Pause ads',
  [TOOL.activate]: 'Activate ads',
  [TOOL.setDailyBudget]: 'Change a daily budget',
  [TOOL.setBid]: 'Change a bid',
  [TOOL.createCampaign]: 'Create a paused campaign',
};
