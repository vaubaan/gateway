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
 *   read campaigns, ad sets, ads, insights    meta-ads.read-ads           on the ad account
 *   pause                                     meta-ads.pause
 *   daily budget, bid (within the ceiling)    meta-ads.budget-write
 *   create a campaign (always paused)         meta-ads.create-paused
 *   activate                                  meta-ads.activate
 *
 * The ceilings an ad account's users set are checked by `readCall` before any part exists: an
 * amount above them is declined, whatever the labels allow.
 */

import { declinedOf, ROOT_UNKNOWN, rootResourceOf } from '@vaubaan/plugin-sdk';
import type { PartsOutcome, Resource, Slice } from '@vaubaan/plugin-sdk';

import { readCall } from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { AD_ACCOUNT_TYPE, BUSINESS_TYPE, metaAdsResourceTypes } from './resource-types.ts';

// The type ids live beside the tree (`resource-types.ts`), which `parts` reads for the root.
export { AD_ACCOUNT_TYPE, BUSINESS_TYPE };

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readAdAccounts: a('read-ad-accounts'),
  readAds: a('read-ads'),
  pause: a('pause'),
  budgetWrite: a('budget-write'),
  createPaused: a('create-paused'),
  activate: a('activate'),
} as const;

/** The action of one 5.x slice of the reader on an ad account. */
function actionOfSlice(slice: Slice): string | null {
  if (slice.action === 'R') return ACTION.readAds;
  const names = slice.path.filter((s) => s.kind === 'name').map((s) => s.value);
  const verb = names[names.length - 1];
  if (verb === 'pause') return ACTION.pause;
  if (verb === 'activate') return ACTION.activate;
  if (verb === 'budget' || verb === 'bid') return ACTION.budgetWrite;
  if (names.length === 2 && names[1] === 'campaign') return ACTION.createPaused;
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
    // The list of the mission's ad accounts: a root action, answered by the gateway.
    const root = rootResourceOf(resources, metaAdsResourceTypes);
    if (root === undefined) return { declined: ROOT_UNKNOWN };
    return { parts: [{ type: BUSINESS_TYPE, resource: root.ref, action: ACTION.readAdAccounts }] };
  }
  const actions = new Set(call.slices.map(actionOfSlice));
  if (actions.has(null) || actions.size === 0) {
    return { declined: `${tool}: no action of the plugin names this call` };
  }
  const account = call.account;
  return {
    parts: [...actions].map((action) => ({
      type: AD_ACCOUNT_TYPE,
      resource: account,
      action: action as string,
    })),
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
};
