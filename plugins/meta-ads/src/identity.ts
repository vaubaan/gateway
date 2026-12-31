/**
 * Identity of the `meta-ads` service — the one place its ids are written.
 *
 * The plugin id, the action ids, the tool names, the resources
 * `discoverResources` returns and the credential field are derived from this
 * module. The ids of `actions.yaml`, and the package name in `package.json`,
 * are the other places the id is written.
 */

import { toolPrefixFor } from '@vaubaan/plugin-sdk';

/** The service id. */
export const SERVICE_ID = 'meta-ads';

/** Name of the secret field of the `api-key` credential : the System User token. */
export const TOKEN_FIELD = 'access_token';

/** The Graph API version the plugin speaks (Marketing API docs, read 2026-12-01). */
export const GRAPH_VERSION = 'v27.0';

/** The Graph API. */
export const GRAPH_API_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

const prefix = toolPrefixFor(SERVICE_ID);

/** The MCP tool names. Declared in `tools.ts`, read in `call.ts`. */
export const TOOL = {
  listAdAccounts: `${prefix}list_ad_accounts`,
  listCampaigns: `${prefix}list_campaigns`,
  getCampaign: `${prefix}get_campaign`,
  listAdSets: `${prefix}list_ad_sets`,
  getAdSet: `${prefix}get_ad_set`,
  listAds: `${prefix}list_ads`,
  getAd: `${prefix}get_ad`,
  getInsights: `${prefix}get_insights`,
  pause: `${prefix}pause`,
  activate: `${prefix}activate`,
  setDailyBudget: `${prefix}set_daily_budget`,
  setBid: `${prefix}set_bid`,
  createCampaign: `${prefix}create_campaign`,
  listPages: `${prefix}list_pages`,
  listInstagramAccounts: `${prefix}list_instagram_accounts`,
  listCustomAudiences: `${prefix}list_custom_audiences`,
  createCustomAudience: `${prefix}create_custom_audience`,
  addAudienceMembers: `${prefix}add_audience_members`,
  listPixels: `${prefix}list_pixels`,
  createAdSet: `${prefix}create_ad_set`,
  uploadImage: `${prefix}upload_image`,
  uploadVideo: `${prefix}upload_video`,
  getVideo: `${prefix}get_video`,
  createAdCreative: `${prefix}create_ad_creative`,
  createAd: `${prefix}create_ad`,
  launchCampaign: `${prefix}launch_campaign`,
} as const;
