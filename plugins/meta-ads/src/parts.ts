/**
 * How the `meta-ads` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/meta-ads.md ; docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/meta-ads.md.
 *
 * Pure. The call is read once, by `readCall` (`call.ts`), the reader `execute` sends from:
 *
 *   list the mission's ad accounts            meta-ads.read-ad-accounts   on the business
 *   list the mission's Pages, Instagram accts meta-ads.read-pages         on the business
 *   read campaigns, ad sets, ads, insights,
 *     creatives, pixels, a video              meta-ads.read-ads           on the ad account
 *   list the custom audiences                 meta-ads.read-audiences
 *   create a customer-list audience           meta-ads.create-audience
 *   add its members, as hashes                meta-ads.add-audience-members
 *   pause                                     meta-ads.pause
 *   daily budget, bid (within the ceiling)    meta-ads.budget-write
 *   create a campaign, an ad set, a creative
 *     or an ad (always paused)                meta-ads.create-paused
 *   import an image or a video                meta-ads.upload-media
 *   activate, launch                          meta-ads.activate
 *   a creative's Page                         meta-ads.advertise-as-page       on the Page
 *   a creative's Instagram account            meta-ads.advertise-as-instagram  on the account
 *
 * The ceilings an ad account's users set are checked by `readCall` before any part exists: an
 * amount above them is declined, whatever the labels allow.
 */

import { declinedOf, ROOT_UNKNOWN, rootResourceOf } from '@vaubaan/plugin-sdk';
import type { PartsOutcome, Resource, Slice } from '@vaubaan/plugin-sdk';

import { readCall } from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import {
  AD_ACCOUNT_TYPE,
  BUSINESS_TYPE,
  INSTAGRAM_TYPE,
  PAGE_TYPE,
  metaAdsResourceTypes,
} from './resource-types.ts';

// The type ids live beside the tree (`resource-types.ts`), which `parts` reads for the root.
export { AD_ACCOUNT_TYPE, BUSINESS_TYPE, INSTAGRAM_TYPE, PAGE_TYPE };

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readAdAccounts: a('read-ad-accounts'),
  readPages: a('read-pages'),
  readAds: a('read-ads'),
  readAudiences: a('read-audiences'),
  createAudience: a('create-audience'),
  addAudienceMembers: a('add-audience-members'),
  pause: a('pause'),
  budgetWrite: a('budget-write'),
  createPaused: a('create-paused'),
  uploadMedia: a('upload-media'),
  activate: a('activate'),
  advertiseAsPage: a('advertise-as-page'),
  advertiseAsInstagram: a('advertise-as-instagram'),
} as const;

/** What a creation names, after the ad account: a level or a medium. */
const CREATED = new Set(['campaign', 'adset', 'creative', 'ad']);
const IMPORTED = new Set(['image', 'video']);

/** The action of one slice of the reader on an ad account. */
function actionOfSlice(slice: Slice): string | null {
  const names = slice.path.filter((s) => s.kind === 'name').map((s) => s.value);
  if (slice.action === 'R') return names[1] === 'audience' ? ACTION.readAudiences : ACTION.readAds;
  const verb = names[names.length - 1];
  if (names[1] === 'audience') {
    if (names.length === 2) return ACTION.createAudience;
    return verb === 'members' ? ACTION.addAudienceMembers : null;
  }
  if (verb === 'pause') return ACTION.pause;
  if (verb === 'activate' || verb === 'launch') return ACTION.activate;
  if (verb === 'budget' || verb === 'bid') return ACTION.budgetWrite;
  if (names.length === 2 && CREATED.has(names[1]!)) return ACTION.createPaused;
  if (names.length === 2 && IMPORTED.has(names[1]!)) return ACTION.uploadMedia;
  return null;
}

export function partsOfMetaAds(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const call = readCall(tool, args, resources);
  if ('denied' in call) return declinedOf(call);
  if (call.account === null) {
    // A list of the mission's ad accounts, or of its Pages and Instagram accounts: a root
    // action, answered by the gateway.
    const root = rootResourceOf(resources, metaAdsResourceTypes);
    if (root === undefined) return { declined: ROOT_UNKNOWN };
    const action = call.answer === 'ad-accounts' ? ACTION.readAdAccounts : ACTION.readPages;
    return { parts: [{ type: BUSINESS_TYPE, resource: root.ref, action }] };
  }
  const actions = new Set(call.slices.map(actionOfSlice));
  if (actions.has(null) || actions.size === 0) {
    return { declined: `${tool}: no action of the plugin names this call` };
  }
  const account = call.account;
  return {
    parts: [
      ...[...actions].map((action) => ({
        type: AD_ACCOUNT_TYPE,
        resource: account,
        action: action as string,
      })),
      // A creative speaks in the name of its Page, and of its Instagram account when it has one.
      ...call.identities.map((identity) => ({
        type: identity.type,
        resource: identity.ref,
        action: identity.type === PAGE_TYPE ? ACTION.advertiseAsPage : ACTION.advertiseAsInstagram,
      })),
    ],
  };
}

const READS = [
  TOOL.listCampaigns,
  TOOL.getCampaign,
  TOOL.listAdSets,
  TOOL.getAdSet,
  TOOL.listAds,
  TOOL.getAd,
  TOOL.getInsights,
  TOOL.listPixels,
  TOOL.getVideo,
];

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const metaAdsToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listAdAccounts]: [ACTION.readAdAccounts],
  ...Object.fromEntries(READS.map((tool) => [tool, [ACTION.readAds]])),
  [TOOL.pause]: [ACTION.pause],
  [TOOL.activate]: [ACTION.activate],
  [TOOL.setDailyBudget]: [ACTION.budgetWrite],
  [TOOL.setBid]: [ACTION.budgetWrite],
  [TOOL.createCampaign]: [ACTION.createPaused],
  [TOOL.listPages]: [ACTION.readPages],
  [TOOL.listInstagramAccounts]: [ACTION.readPages],
  [TOOL.listCustomAudiences]: [ACTION.readAudiences],
  [TOOL.createCustomAudience]: [ACTION.createAudience],
  [TOOL.addAudienceMembers]: [ACTION.addAudienceMembers],
  [TOOL.createAdSet]: [ACTION.createPaused],
  [TOOL.uploadImage]: [ACTION.uploadMedia],
  [TOOL.uploadVideo]: [ACTION.uploadMedia],
  [TOOL.createAdCreative]: [
    ACTION.createPaused,
    ACTION.advertiseAsPage,
    ACTION.advertiseAsInstagram,
  ],
  [TOOL.createAd]: [ACTION.createPaused],
  [TOOL.launchCampaign]: [ACTION.activate],
};
