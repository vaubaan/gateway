/**
 * `@vaubaan/plugin-brevo` — Brevo email : transactional sends decided per
 * recipient on its label, contact lists, email campaigns. Email only.
 *
 * Spec     : docs/spec/brevo.md.
 * Handbook : docs/handbook/services/brevo.md.
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadCatalogFile,
  loadActionsYaml,
} from '@vaubaan/plugin-sdk';

import { classifyBrevo } from './classify.ts';
import { partsOfBrevo, brevoToolActions } from './parts.ts';
import { brevoResourceTypes } from './resource-types.ts';
import { brevoCredential } from './credential.ts';
import { brevoDataModel } from './data-model.ts';
import { brevoPaths } from './paths.ts';
import { brevoExamples } from './examples.ts';
import { discoverBrevoResources, executeBrevo } from './execute.ts';
import { BREVO_ICON, BREVO_ICON_COLOR } from './icon.ts';
import { SERVICE_ID } from './identity.ts';
import { brevoToolTitles, brevoTools } from './tools.ts';

// `catalogPathNextTo` keeps the path a filesystem path the bundler leaves alone
// (docs/handbook/plugin-sdk.md).
export const brevoCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

// SDK 6: the actions sit next to this module too (`src/actions.yaml`).
export const brevoActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  brevoResourceTypes,
);

export const brevoPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Brevo',
  icon: BREVO_ICON,
  iconColor: BREVO_ICON_COLOR,
  // Always equal to `version` in this plugin's package.json (a test checks it).
  version: '2.0.0',
  description:
    'Brevo email through its API v3: transactional emails held by who they go to, batches, contact lists and their contacts, and email campaigns drafted then sent. No SMS, no WhatsApp.',
  summary:
    'One account is one Brevo API key; its resources are its sending domains and its contact lists, labelled by the owner. Each recipient of a send is decided on the label the owner sorts it into by rules on the address or its domain, and one no rule matches is Unsorted and receives nothing; a batch and a campaign send each need their own permission.',
  manualRevocation:
    'In Brevo, open SMTP & API, then API Keys, and delete the key this gateway was given.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/brevo.md',
  tools: brevoTools,
  toolTitles: brevoToolTitles,
  examples: brevoExamples,
  dataModel: brevoDataModel,
  paths: brevoPaths,
  catalog: brevoCatalog.catalog,
  credential: brevoCredential,
  classify: classifyBrevo,
  resourceTypes: brevoResourceTypes,
  actions: brevoActions,
  toolActions: brevoToolActions,
  parts: partsOfBrevo,
  // The environment of a call is the owner's label on the domain or list it is rooted at.
  execute: executeBrevo,
  discoverResources: discoverBrevoResources,
});

// The gateway registers a plugin through its default export.
export default brevoPlugin;

export { brevoDataModel, brevoPaths, brevoTools, brevoToolTitles, classifyBrevo };
export { MAX_RECIPIENTS, MAX_VERSIONS, readCall, type BrevoCall } from './call.ts';
export { BREVO_KEYS_PAGE, brevoCredential, verifyBrevoKey } from './credential.ts';
export {
  describeZones,
  discoverBrevoResources,
  executeBrevo,
  request,
  targetedList,
} from './execute.ts';
export {
  EXAMPLE_ACCOUNT,
  EXAMPLE_DOMAIN,
  EXAMPLE_LIST,
  EXAMPLE_STAGING_DOMAIN,
  brevoExamples,
} from './examples.ts';
export { API_KEY_FIELD, BREVO_API_BASE, SERVICE_ID, TOOL } from './identity.ts';
export { parseAddress, worstZone, zoneConfigOf } from './zones.ts';
export * from './parts.ts';
export { brevoResourceTypes } from './resource-types.ts';
