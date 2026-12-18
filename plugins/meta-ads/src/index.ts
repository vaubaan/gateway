/**
 * `@vaubaan/plugin-meta-ads` — Meta ads (Marketing API) with a pasted System
 * User token : read, pause, adjust budgets and bids within the owner's
 * ceilings, create paused campaigns, activate.
 *
 * Spec     : docs/spec/meta-ads.md.
 * Handbook : docs/handbook/services/meta-ads.md.
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadCatalogFile,
  loadActionsYaml,
} from '@vaubaan/plugin-sdk';

import { classifyMetaAds } from './classify.ts';
import { partsOfMetaAds, metaAdsToolActions } from './parts.ts';
import { metaAdsResourceTypes } from './resource-types.ts';
import { metaAdsCredential } from './credential.ts';
import { metaAdsDataModel } from './data-model.ts';
import { metaAdsPaths } from './paths.ts';
import { metaAdsExamples } from './examples.ts';
import { discoverMetaAdsResources, executeMetaAds } from './execute.ts';
import { META_ADS_ICON, META_ADS_ICON_COLOR } from './icon.ts';
import { SERVICE_ID } from './identity.ts';
import { metaAdsToolTitles, metaAdsTools } from './tools.ts';

// `catalogPathNextTo` keeps the path a filesystem path the bundler leaves alone
// (docs/handbook/plugin-sdk.md).
export const metaAdsCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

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
  version: '2.0.0',
  description:
    'Meta ads through the Marketing API: read campaigns, ad sets, ads and results, pause, change a daily budget or a bid within the ceiling the owner sets, create paused campaigns, and activate.',
  summary:
    "One account is one System User token of your own Business Manager; one resource is one ad account it was given. Each ad account carries two ceilings its owner sets, max_daily_budget and max_bid, in major units of its currency (['50'] is 50 per day): no budget or bid change is accepted without them or above them, and an activation, which starts spending, is the highest permission.",
  manualRevocation:
    'In Meta Business Settings, open Users, then System users, and remove the system user or revoke its token.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/meta-ads.md',
  tools: metaAdsTools,
  toolTitles: metaAdsToolTitles,
  examples: metaAdsExamples,
  dataModel: metaAdsDataModel,
  paths: metaAdsPaths,
  catalog: metaAdsCatalog.catalog,
  credential: metaAdsCredential,
  classify: classifyMetaAds,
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

export { classifyMetaAds, metaAdsDataModel, metaAdsPaths, metaAdsTools, metaAdsToolTitles };
export { readCall, resolveAccount, type MetaAdsCall } from './call.ts';
export {
  META_APPS_PAGE,
  META_SYSTEM_USERS_PAGE,
  metaAdsCredential,
  verifyMetaAdsToken,
} from './credential.ts';
export {
  TOKEN_WITHHELD,
  discoverMetaAdsResources,
  executeMetaAds,
  missionAccounts,
  request,
  withholdToken,
} from './execute.ts';
export { EXAMPLE_ACCOUNT, EXAMPLE_BUSINESS, metaAdsExamples } from './examples.ts';
export { GRAPH_API_BASE, GRAPH_VERSION, SERVICE_ID, TOKEN_FIELD, TOOL } from './identity.ts';
export { CEILINGS, amountOf, ceilingOf, offsetOf, toMinor } from './money.ts';
export * from './parts.ts';
export { metaAdsResourceTypes } from './resource-types.ts';
