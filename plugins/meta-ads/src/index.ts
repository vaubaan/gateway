/**
 * `@vaubaan/plugin-meta-ads` — Meta ads (Marketing API) with a pasted System
 * User token : read, pause, adjust budgets and bids within the owner's
 * ceilings, prepare whole campaigns paused under the mission's Pages, launch.
 *
 * Spec     : docs/spec/meta-ads.md.
 * Handbook : docs/handbook/services/meta-ads.md.
 */

import { catalogPathNextTo, definePlugin, loadActionsYaml } from '@vaubaan/plugin-sdk';

import { partsOfMetaAds, metaAdsToolActions } from './parts.ts';
import { metaAdsResourceTypes } from './resource-types.ts';
import { metaAdsCredential } from './credential.ts';
import { metaAdsExamples } from './examples.ts';
import { discoverMetaAdsResources, executeMetaAds } from './execute.ts';
import { META_ADS_ICON, META_ADS_ICON_COLOR } from './icon.ts';
import { SERVICE_ID } from './identity.ts';
import { metaAdsToolTitles, metaAdsTools } from './tools.ts';

// SDK 6: the actions sit next to this module too (`src/actions.yaml`).
export const metaAdsActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  metaAdsResourceTypes,
);

export const metaAdsPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Meta Ads',
  icon: META_ADS_ICON,
  iconColor: META_ADS_ICON_COLOR,
  // Always equal to `version` in this plugin's package.json (a test checks it).
  version: '3.0.2',
  description:
    'Meta ads through the Marketing API: read campaigns, ad sets, ads and results, pause, change a daily budget or a bid within the ceiling the owner sets, prepare whole campaigns paused (ad sets, images and videos, creatives, ads) under the Pages the mission picks, and launch them.',
  summary:
    "One account is one System User token of your own Business Manager; its resources are the ad accounts, Facebook Pages and Instagram accounts it was given. Each ad account carries two ceilings its owner sets, max_daily_budget and max_bid, in major units of its currency (['50'] is 50 per day): no budget or bid, on a change or a new ad set, is accepted without them or above them. Everything is created paused; an activation or a launch, which starts spending, is the highest permission.",
  manualRevocation:
    'In Meta Business Settings, open Users, then System users, and remove the system user or revoke its token.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/meta-ads.md',
  tools: metaAdsTools,
  toolTitles: metaAdsToolTitles,
  examples: metaAdsExamples,
  credential: metaAdsCredential,
  resourceTypes: metaAdsResourceTypes,
  actions: metaAdsActions,
  toolActions: metaAdsToolActions,
  parts: partsOfMetaAds,
  // The environment of a call is the owner's label on the ad account resource.
  execute: executeMetaAds,
  discoverResources: discoverMetaAdsResources,
});

// The gateway registers a plugin through its default export.
export default metaAdsPlugin;

export { metaAdsTools, metaAdsToolTitles };
export { readCall, resolveAccount, type MetaAdsCall } from './call.ts';
export {
  META_ADS_PERMISSIONS,
  META_APPS_PAGE,
  META_SYSTEM_USERS_PAGE,
  metaAdsCredential,
  verifyMetaAdsToken,
} from './credential.ts';
export {
  APP_IN_DEVELOPMENT_HINT,
  EMPTY_NOTES,
  TOKEN_WITHHELD,
  discoverMetaAdsResources,
  executeMetaAds,
  missionAccounts,
  request,
  withholdToken,
} from './execute.ts';
export {
  EXAMPLE_ACCOUNT,
  EXAMPLE_BUSINESS,
  EXAMPLE_INSTAGRAM,
  EXAMPLE_JPEG,
  EXAMPLE_PAGE,
  metaAdsExamples,
} from './examples.ts';
export { GRAPH_API_BASE, GRAPH_VERSION, SERVICE_ID, TOKEN_FIELD, TOOL } from './identity.ts';
export { CEILINGS, amountOf, ceilingOf, offsetOf, toMinor } from './money.ts';
export * from './parts.ts';
export { metaAdsResourceTypes } from './resource-types.ts';
export { IMAGE_MAX_BYTES } from './call.ts';
export { META_ADS_ENUMS, ROOT_TOOLS } from './tools.ts';
