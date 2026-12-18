/**
 * `@vaubaan/plugin-posthog` — PostHog product analytics : dashboards,
 * insights, experiments, errors, SQL over events, and feature flags.
 *
 * Spec     : docs/spec/posthog.md.
 * ADR      : docs/decisions/posthog-tools-from-the-rest-api.md.
 * Handbook : docs/handbook/services/posthog.md.
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadCatalogFile,
  loadActionsYaml,
} from '@vaubaan/plugin-sdk';

import { classifyPosthog } from './classify.ts';
import { partsOfPosthog, posthogToolActions } from './parts.ts';
import { posthogResourceTypes } from './resource-types.ts';
import { posthogCredential } from './credential.ts';
import { posthogDataModel } from './data-model.ts';
import { posthogPaths } from './paths.ts';
import { posthogExamples } from './examples.ts';
import { discoverPosthogResources, executePosthog } from './execute.ts';
import { POSTHOG_ICON, POSTHOG_ICON_COLOR } from './icon.ts';
import { SERVICE_ID } from './identity.ts';
import { posthogToolTitles, posthogTools } from './tools.ts';

// `catalogPathNextTo` keeps the path a filesystem path the bundler leaves alone
// (docs/handbook/plugin-sdk.md).
export const posthogCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

// SDK 6: the actions sit next to this module too (`src/actions.yaml`).
export const posthogActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  posthogResourceTypes,
);

export const posthogPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'PostHog',
  icon: POSTHOG_ICON,
  iconColor: POSTHOG_ICON_COLOR,
  // Always equal to `version` in this plugin's package.json (a test checks it).
  version: '2.0.0',
  description:
    'PostHog product analytics through its REST API: read dashboards, insights, experiments and errors, query events in SQL, save analyses, and change feature flags.',
  summary:
    "One account is one PostHog personal API key, in the US or EU region; one resource is one project the key reaches, labelled by the account's owner. Reading analyses, querying raw events (personal data), saving analyses and changing feature flags are four separate permissions; a flag change reaches the product's users at once.",
  manualRevocation:
    'In PostHog, open Settings, then Personal API keys, and delete the key this gateway was given.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/posthog.md',
  tools: posthogTools,
  toolTitles: posthogToolTitles,
  examples: posthogExamples,
  dataModel: posthogDataModel,
  paths: posthogPaths,
  catalog: posthogCatalog.catalog,
  credential: posthogCredential,
  classify: classifyPosthog,
  resourceTypes: posthogResourceTypes,
  actions: posthogActions,
  toolActions: posthogToolActions,
  parts: partsOfPosthog,
  // The environment of a call is the owner's label on the project resource.
  execute: executePosthog,
  discoverResources: discoverPosthogResources,
});

// The gateway registers a plugin through its default export.
export default posthogPlugin;

export { classifyPosthog, posthogDataModel, posthogPaths, posthogTools, posthogToolTitles };
export { issueId, numericId, readCall, resolveProject, type PosthogCall } from './call.ts';
export {
  POSTHOG_KEYS_PAGE,
  POSTHOG_KEY_PERMISSIONS,
  posthogCredential,
  verifyPosthogKey,
} from './credential.ts';
export { discoverPosthogResources, executePosthog, regionOf, request } from './execute.ts';
export { EXAMPLE_PROD, EXAMPLE_STAGING, posthogExamples } from './examples.ts';
export {
  API_KEY_FIELD,
  REGION_FIELD,
  REGION_HOSTS,
  SERVICE_ID,
  TOOL,
  TOOL_PREFIX,
} from './identity.ts';
export * from './parts.ts';
export { posthogResourceTypes } from './resource-types.ts';
