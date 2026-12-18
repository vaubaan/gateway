/**
 * `@vaubaan/plugin-mux` — Mux video : assets, uploads, playback ids, live
 * streams and playback metrics.
 *
 * Spec     : docs/spec/mux.md.
 * Handbook : docs/handbook/services/mux.md.
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadActionsYaml,
  loadCatalogFile,
} from '@vaubaan/plugin-sdk';

import { classifyMux } from './classify.ts';
import { muxCredential } from './credential.ts';
import { muxDataModel } from './data-model.ts';
import { muxToolActions, partsOfMux } from './parts.ts';
import { muxPaths } from './paths.ts';
import { muxResourceTypes } from './resource-types.ts';
import { muxExamples } from './examples.ts';
import { discoverMuxResources, executeMux } from './execute.ts';
import { MUX_ICON, MUX_ICON_COLOR } from './icon.ts';
import { SERVICE_ID } from './identity.ts';
import { muxToolTitles, muxTools } from './tools.ts';

// `catalogPathNextTo` keeps the path a filesystem path the bundler leaves alone
// (docs/handbook/plugin-sdk.md).
export const muxCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

// SDK 6: the actions sit next to this module too (`src/actions.yaml`).
export const muxActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  muxResourceTypes,
);

export const muxPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Mux',
  icon: MUX_ICON,
  iconColor: MUX_ICON_COLOR,
  // Always equal to `version` in this plugin's package.json (a test checks it).
  version: '2.0.0',
  description:
    'Mux video through its REST API: list and read videos and live streams, import a video from a URL, publish or withdraw it, delete it, run live streams, and read playback metrics. Stream keys are never shown.',
  summary:
    "One account is one Mux access token, which works in one environment: the account's one resource, labelled by its owner. Importing, publishing a video publicly, deleting a video and running live streams are separate permissions; stream keys never reach the agent.",
  manualRevocation:
    'In the Mux dashboard, open Settings, then Access Tokens, and revoke the token this gateway was given.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/mux.md',
  tools: muxTools,
  toolTitles: muxToolTitles,
  examples: muxExamples,
  dataModel: muxDataModel,
  paths: muxPaths,
  catalog: muxCatalog.catalog,
  credential: muxCredential,
  classify: classifyMux,
  resourceTypes: muxResourceTypes,
  actions: muxActions,
  toolActions: muxToolActions,
  parts: partsOfMux,
  // The environment of a call is the owner's label on the environment resource.
  execute: executeMux,
  discoverResources: discoverMuxResources,
});

// The gateway registers a plugin through its default export.
export default muxPlugin;

export { classifyMux, muxDataModel, muxPaths, muxTools, muxToolTitles };
export { METRICS, readCall, resolveEnvironment, type MuxCall } from './call.ts';
export {
  MUX_TOKENS_PAGE,
  MUX_TOKEN_PERMISSIONS,
  muxCredential,
  verifyMuxToken,
} from './credential.ts';
export {
  STREAM_KEY_WITHHELD,
  discoverMuxResources,
  executeMux,
  queryOf,
  request,
  whoami,
  withholdStreamKeys,
} from './execute.ts';
export { ACTION, ENVIRONMENT_TYPE, muxToolActions, partsOfMux } from './parts.ts';
export { muxResourceTypes } from './resource-types.ts';
export { EXAMPLE_DEVELOPMENT, EXAMPLE_PRODUCTION, muxExamples } from './examples.ts';
export { MUX_API_BASE, SERVICE_ID, TOKEN_ID_FIELD, TOKEN_SECRET_FIELD, TOOL } from './identity.ts';
