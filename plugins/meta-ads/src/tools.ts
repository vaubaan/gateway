/**
 * MCP tools of the `meta-ads` service : the Marketing API, read and steer.
 *
 * Spec     : docs/spec/meta-ads.md.
 * Handbook : docs/handbook/services/meta-ads.md.
 *
 * Every tool but the lists of the mission's ad accounts, Pages and Instagram accounts takes `ad_account`, required, the numeric id of a
 * mission ad account (no `act_`) : it is never deduced, even when the mission holds one. Amounts are in major
 * units of the account's currency (`25.5` is 25.50 EUR on a EUR account).
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { FILE_SOURCES, MEMBERS_PER_CALL, NORMALIZE, NORMALIZE_EXAMPLE } from './audiences.ts';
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

/** The tools answered from the mission's resources, on the business: they name no ad account. */
export const ROOT_TOOLS: readonly string[] = [
  TOOL.listAdAccounts,
  TOOL.listPages,
  TOOL.listInstagramAccounts,
];

function tool(
  name: string,
  description: string,
  properties: Readonly<Record<string, unknown>>,
  required: readonly string[] = [],
): McpToolDeclaration {
  const root = ROOT_TOOLS.includes(name);
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties: { ...account, ...properties },
      ...(root
        ? required.length > 0
          ? { required: [...required] }
          : {}
        : { required: ['ad_account', ...required] }),
    },
  };
}

const id = (description: string) => ({ type: 'string', description });

const OPTIMIZATION_GOALS = [
  'LINK_CLICKS',
  'LANDING_PAGE_VIEWS',
  'IMPRESSIONS',
  'REACH',
  'OFFSITE_CONVERSIONS',
  'VALUE',
  'POST_ENGAGEMENT',
  'THRUPLAY',
  'LEAD_GENERATION',
] as const;

const CALLS_TO_ACTION = [
  'LEARN_MORE',
  'SHOP_NOW',
  'SIGN_UP',
  'SUBSCRIBE',
  'BOOK_NOW',
  'CONTACT_US',
  'DOWNLOAD',
  'GET_OFFER',
  'GET_QUOTE',
  'APPLY_NOW',
  'ORDER_NOW',
  'BUY_NOW',
  'WATCH_MORE',
  'NO_BUTTON',
] as const;

const CONVERSION_EVENTS = [
  'PURCHASE',
  'ADD_TO_CART',
  'INITIATED_CHECKOUT',
  'ADD_PAYMENT_INFO',
  'LEAD',
  'COMPLETE_REGISTRATION',
  'CONTACT',
  'SUBSCRIBE',
  'START_TRIAL',
  'CONTENT_VIEW',
  'SEARCH',
] as const;

export const META_ADS_ENUMS = {
  optimizationGoals: OPTIMIZATION_GOALS,
  billingEvents: ['IMPRESSIONS', 'LINK_CLICKS', 'THRUPLAY'] as const,
  bidStrategies: ['LOWEST_COST_WITHOUT_CAP', 'LOWEST_COST_WITH_BID_CAP', 'COST_CAP'] as const,
  callsToAction: CALLS_TO_ACTION,
  conversionEvents: CONVERSION_EVENTS,
  platforms: ['facebook', 'instagram', 'audience_network', 'messenger'] as const,
  facebookPositions: [
    'feed',
    'right_hand_column',
    'marketplace',
    'video_feeds',
    'story',
    'search',
    'profile_feed',
    'facebook_reels',
  ] as const,
  instagramPositions: [
    'stream',
    'story',
    'explore',
    'explore_home',
    'reels',
    'profile_feed',
  ] as const,
} as const;

const strings = (values: readonly string[], description: string) => ({
  type: 'array',
  items: { type: 'string', enum: [...values] },
  description,
});

const card = {
  type: 'object',
  properties: {
    image_hash: id('Hash of an image of the ad account (upload_image).'),
    video_id: id('Id of a ready video of the ad account (upload_video, get_video).'),
    link: { type: 'string', description: 'https address the card opens.' },
    headline: { type: 'string' },
    description: { type: 'string' },
  },
  required: ['link'],
};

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
  tool(
    TOOL.listPages,
    'List the Facebook Pages of the mission, the ones an ad may show under: id and name.',
    {},
  ),
  tool(
    TOOL.listInstagramAccounts,
    'List the Instagram accounts of the mission, the ones an ad may show as on Instagram: id and name.',
    {},
  ),
  tool(
    TOOL.listCustomAudiences,
    'List the custom audiences of an ad account: name, kind and approximate size, to target or exclude in an ad set.',
    page,
  ),
  tool(
    TOOL.createCustomAudience,
    'Create an empty customer-list custom audience on an ad account; answers its id. Its members are added with add_audience_members, as hashes. Nothing targets it until an ad set names it.',
    {
      name: { type: 'string', description: 'Its name in the ad account (at most 200 characters).' },
      description: { type: 'string', description: 'What the list is (at most 500 characters).' },
      customer_file_source: {
        type: 'string',
        enum: [...FILE_SOURCES],
        description:
          'Where the list comes from: collected from the customers themselves, from partners, or both.',
      },
    },
    ['name', 'customer_file_source'],
  ),
  tool(
    TOOL.addAudienceMembers,
    `Add members to a custom audience of the ad account, as SHA-256 hashes of emails, at most ${MEMBERS_PER_CALL} per call (send more in several calls). ${NORMALIZE} ${NORMALIZE_EXAMPLE} Uppercase or malformed hashes refuse the whole call. Answers what Meta counted (received, invalid); Meta may take up to 24 hours to apply them.`,
    {
      audience_id: id('A custom audience of the ad account (create_custom_audience).'),
      hashes: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        maxItems: MEMBERS_PER_CALL,
        description: 'SHA-256 of each trimmed, lowercased email, 64 lowercase hex characters.',
      },
    },
    ['audience_id', 'hashes'],
  ),
  tool(
    TOOL.listPixels,
    'List the pixels of an ad account, to name the one an ad set counts conversions with.',
    page,
  ),
  tool(
    TOOL.createAdSet,
    "Create an ad set in a campaign, always paused. Budget and bid in major units of the account's currency, within the account's ceilings; no lifetime budget.",
    {
      campaign_id: id('The campaign of the ad account it goes in.'),
      name: { type: 'string' },
      optimization_goal: { type: 'string', enum: [...OPTIMIZATION_GOALS] },
      billing_event: {
        type: 'string',
        enum: ['IMPRESSIONS', 'LINK_CLICKS', 'THRUPLAY'],
        description: 'IMPRESSIONS when omitted.',
      },
      daily_budget: {
        type: 'number',
        description:
          'Daily budget, e.g. 25.5 for 25.50; omit when the campaign carries the budget.',
      },
      bid_strategy: {
        type: 'string',
        enum: ['LOWEST_COST_WITHOUT_CAP', 'LOWEST_COST_WITH_BID_CAP', 'COST_CAP'],
      },
      bid_amount: { type: 'number', description: 'Bid or cost cap, e.g. 1.2 for 1.20.' },
      countries: {
        type: 'array',
        items: { type: 'string' },
        description: 'Two-letter country codes the ad set targets (at least one).',
      },
      age_min: { type: 'integer', minimum: 18, maximum: 65 },
      age_max: { type: 'integer', minimum: 18, maximum: 65 },
      genders: strings(['male', 'female'], 'Both when omitted.'),
      custom_audiences: {
        type: 'array',
        items: { type: 'string' },
        description: 'Ids of audiences of the ad account to target.',
      },
      excluded_custom_audiences: {
        type: 'array',
        items: { type: 'string' },
        description: 'Ids of audiences of the ad account to exclude.',
      },
      advantage_audience: {
        type: 'boolean',
        description:
          'Whether Meta may reach beyond this targeting (Advantage+ audience). Off when omitted.',
      },
      publisher_platforms: strings(
        META_ADS_ENUMS.platforms,
        'Where the ads show; every placement Meta chooses when omitted.',
      ),
      facebook_positions: strings(META_ADS_ENUMS.facebookPositions, 'Facebook placements.'),
      instagram_positions: strings(META_ADS_ENUMS.instagramPositions, 'Instagram placements.'),
      pixel_id: id('The pixel of the ad account that counts the conversions.'),
      conversion_event: {
        type: 'string',
        enum: [...CONVERSION_EVENTS],
        description: 'The event the pixel counts; with pixel_id.',
      },
      start_time: { type: 'string', description: 'ISO 8601 start, e.g. 2027-01-05T08:00:00+0100.' },
      end_time: { type: 'string', description: 'ISO 8601 end.' },
    },
    ['campaign_id', 'name', 'optimization_goal', 'countries'],
  ),
  tool(
    TOOL.uploadImage,
    'Import a JPEG or PNG image, in base64, into the ad account; answers its hash. At most 8 MB once decoded.',
    {
      image_base64: { type: 'string', description: 'The image file, base64.' },
      name: { type: 'string', description: 'Its name in the library.' },
    },
    ['image_base64'],
  ),
  tool(
    TOOL.uploadVideo,
    'Import a video into the ad account from an https address Meta fetches; answers its id. Meta processes it before an ad may use it: read get_video.',
    {
      file_url: { type: 'string', description: 'https address of the video file.' },
      name: { type: 'string', description: 'Its name in the library.' },
    },
    ['file_url'],
  ),
  tool(
    TOOL.getVideo,
    "Read a video of the ad account: its name and whether Meta finished processing it (status.video_status 'ready').",
    { video_id: id('The video id upload_video answered.') },
    ['video_id'],
  ),
  tool(
    TOOL.createAdCreative,
    'Build a creative under a Page of the mission, and an Instagram account of the mission when it shows on Instagram: a single image, a video or a carousel of 2 to 10 cards. Spends nothing.',
    {
      name: { type: 'string' },
      page_id: id('A Page of the mission (list_pages).'),
      instagram_user_id: id('An Instagram account of the mission (list_instagram_accounts).'),
      format: { type: 'string', enum: ['image', 'video', 'carousel'] },
      message: { type: 'string', description: 'The text above the ad.' },
      link: { type: 'string', description: 'https address the ad opens.' },
      headline: { type: 'string' },
      description: { type: 'string' },
      call_to_action: {
        type: 'string',
        enum: [...CALLS_TO_ACTION],
        description: 'LEARN_MORE when omitted.',
      },
      image_hash: id('For image: an image hash of the ad account; for video: its thumbnail.'),
      video_id: id('For video: a ready video of the ad account.'),
      cards: {
        type: 'array',
        items: card,
        minItems: 2,
        maxItems: 10,
        description: 'For carousel: 2 to 10 cards.',
      },
    },
    ['name', 'page_id', 'format', 'link'],
  ),
  tool(
    TOOL.createAd,
    'Create an ad in an ad set from a creative, always paused. Meta reviews it; it shows only once launched.',
    {
      adset_id: id('The ad set of the ad account it goes in.'),
      creative_id: id('A creative of the ad account (create_ad_creative).'),
      name: { type: 'string' },
      conversion_domain: {
        type: 'string',
        description:
          'The domain conversions happen on (example.com), when the ad set counts a pixel.',
      },
    },
    ['adset_id', 'creative_id', 'name'],
  ),
  tool(
    TOOL.launchCampaign,
    "Launch a paused campaign: activate its ads, then its ad sets, then the campaign, after checking every ad set's budget and bid against the account's ceilings again. Spending starts; one yes covers the whole campaign.",
    { campaign_id: id('The campaign of the ad account to launch.') },
    ['campaign_id'],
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
  [TOOL.listPages]: 'List Pages',
  [TOOL.listInstagramAccounts]: 'List Instagram accounts',
  [TOOL.listCustomAudiences]: 'List custom audiences',
  [TOOL.createCustomAudience]: 'Create a customer-list audience',
  [TOOL.addAudienceMembers]: 'Add audience members',
  [TOOL.listPixels]: 'List pixels',
  [TOOL.createAdSet]: 'Create a paused ad set',
  [TOOL.uploadImage]: 'Import an image',
  [TOOL.uploadVideo]: 'Import a video',
  [TOOL.getVideo]: 'Read a video',
  [TOOL.createAdCreative]: 'Build a creative',
  [TOOL.createAd]: 'Create a paused ad',
  [TOOL.launchCampaign]: 'Launch a campaign',
};
