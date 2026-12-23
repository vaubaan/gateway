/**
 * `@vaubaan/plugin-template` — the scaffold every plugin starts from.
 *
 * Spec : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADR  : docs/decisions/plugin-contract-and-credential-spec.md.
 * Guide : plugins/README.md ; docs/handbook/plugin-sdk.md.
 *
 * A plugin imports `@vaubaan/plugin-sdk` only. `definePlugin` validates the
 * definition at import time : id grammar, tool prefixes, catalog service,
 * macro-actions, data-model integrity, credential spec. The YAML catalog is loaded
 * here, once, when the module is first imported (that is, at gateway boot).
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadActionsYaml,
  loadCatalogFile,
} from '@vaubaan/plugin-sdk';

import { classifyTemplate } from './classify.ts';
import { templateCredential } from './credential.ts';
import { templateDataModel } from './data-model.ts';
import { partsOfTemplate, templateToolActions } from './parts.ts';
import { templatePaths } from './paths.ts';
import { templateResourceTypes } from './resource-types.ts';
import { discoverTemplateResources, executeTemplate } from './execute.ts';
import { templateExamples } from './examples.ts';
import { _TEMPLATE_ICON, _TEMPLATE_ICON_COLOR } from './icon.ts';
import { SERVICE_ID } from './identity.ts';
import { templateTools, templateToolTitles } from './tools.ts';

// `catalogPathNextTo` builds a filesystem path from `import.meta.url` ; never
// write `new URL('./risk-catalog.yaml', import.meta.url)` here — the Next.js
// bundler rewrites that literal into a static asset and the YAML cannot be
// read at boot (docs/handbook/plugin-sdk.md).
export const templateCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

// SDK 6: the actions sit next to this module too (`src/actions.yaml`).
export const templateActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  templateResourceTypes,
);

export const templatePlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Template service',
  icon: _TEMPLATE_ICON,
  iconColor: _TEMPLATE_ICON_COLOR,
  // Always equal to `version` in this plugin's package.json (a test checks it).
  version: '0.6.0',
  description: 'Scaffold plugin. Copy it to start a real one.',
  // The paragraph of the service reference (`/services/<id>`), in plain words: what one
  // account is, what one resource is, which labels it carries.
  summary:
    'One account is one API key of the template service; one resource is one workspace. The owner of the account labels each workspace (staging, prod) by hand, and a mission holds labels, each at its own trust levels.',
  manualRevocation: "Delete the API key in the service's dashboard.",
  // Add `docsUrl` once the service handbook exists (docs/handbook/services/<id>.md).
  tools: templateTools,
  // What each tool does, in a few words : the head of an approval request in the web
  // interface ("Delete a widget · <workspace>"). Optional ; a tool without one is shown by its name.
  toolTitles: templateToolTitles,
  // Tools of the service this plugin deliberately does not expose, one sentence each,
  // shown on its public page; never a declared tool, and `classify` refuses the name.
  // Optional : declare it when the risk model leaves a tool out (risk model §7.2).
  // excludedTools: { <a tool name written in identity.ts>: '<why, in one sentence>' },
  // Representative calls of every tool (`examples.ts`) : what the tests run through the kit
  // and the site classifies to show worked calls.
  examples: templateExamples,
  dataModel: templateDataModel,
  // The levels of the paths the classifier emits, in the service's words, what a mission
  // ticks and where labels go (`paths.ts`); checked against the data model.
  paths: templatePaths,
  catalog: templateCatalog.catalog,
  // How an account of this service is obtained : the one way, the
  // simplest the service offers — a key a person makes by hand whenever the
  // service has one. The host runs the flow from this declaration (here : a
  // form with one secret field) ; the plugin writes no route and never reads
  // the environment. The other kinds — `oauth2` (only where the service has
  // no token a person can make), `ssh-key` — are in plugins/README.md, step 5.
  // An `api-key` way carries its guide and its check at paste (`credential.ts`).
  credential: templateCredential,
  classify: classifyTemplate,
  resourceTypes: templateResourceTypes,
  actions: templateActions,
  toolActions: templateToolActions,
  parts: partsOfTemplate,
  execute: executeTemplate,
  discoverResources: discoverTemplateResources,
});

// The gateway registers a plugin through its default export
// (apps/gateway/src/server/compose/shipped-plugins.ts).
export default templatePlugin;

export { classifyTemplate, templateDataModel, templatePaths, templateTools };
export { PATH_IDENT, pathIdent } from './classify.ts';
export { MALFORMED_WIDGET_ID, resolveWorkspace } from './call.ts';
export {
  TEMPLATE_KEYS_PAGE,
  TEMPLATE_KEY_PERMISSIONS,
  templateCredential,
  verifyTemplateKey,
} from './credential.ts';
export { TEMPLATE_API_BASE, discoverTemplateResources, executeTemplate } from './execute.ts';
export { API_KEY_FIELD, SERVICE_ID, TOOL } from './identity.ts';
export { EXAMPLE_PROD, EXAMPLE_STAGING, templateExamples } from './examples.ts';
export { ACTION, partsOfTemplate, templateToolActions } from './parts.ts';
export { ACCOUNT_TYPE, PLANS, templateResourceTypes, WORKSPACE_TYPE } from './resource-types.ts';
