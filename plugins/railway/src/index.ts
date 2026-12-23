/**
 * `@vaubaan/plugin-railway` — the Railway plugin.
 *
 * Spec     : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADRs     : docs/decisions/rewrap-official-mcps.md ;
 *            docs/decisions/plugin-contract-and-credential-spec.md.
 * Handbook : docs/handbook/services/railway.md ; guide : plugins/README.md.
 *
 * The plugin imports `@vaubaan/plugin-sdk` only. `definePlugin` validates the
 * definition at import time ; the YAML catalog is loaded here, once, when the
 * module is first imported (that is, at gateway boot).
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadActionsYaml,
  loadCatalogFile,
} from '@vaubaan/plugin-sdk';

import { classifyRailway } from './classify.ts';
import { environmentsOf, isProjectScopedTool } from './call.ts';
import { railwayDataModel } from './data-model.ts';
import { partsOfRailway, railwayToolActions } from './parts.ts';
import { railwayPaths } from './paths.ts';
import { railwayResourceTypes } from './resource-types.ts';
import { projectsOf } from './environments.ts';
import { RAILWAY_AGENT_HINT, discoverRailwayResources, executeRailway } from './execute.ts';
import { createdRailwayResources } from './created.ts';
import { railwayExamples } from './examples.ts';
import { railwayCredential } from './credential.ts';
import { RAILWAY_ICON, RAILWAY_ICON_COLOR } from './icon.ts';
import {
  SERVICE_ID,
  RAILWAY_GRAPHQL_URL,
  RAILWAY_MCP_SERVER,
  RAILWAY_MCP_URL,
  TOOL,
  TOOL_PREFIX,
} from './identity.ts';
import { railwayToolTitles } from './tool-titles.ts';
import { railwayTools, toUpstreamName } from './tools.ts';

// The YAML sits next to this module ; `catalogPathNextTo` keeps the path a
// filesystem path the bundler leaves alone (docs/handbook/plugin-sdk.md).
export const railwayCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

// SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts).
export const railwayActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  railwayResourceTypes,
);

export const railwayPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Railway',
  icon: RAILWAY_ICON,
  iconColor: RAILWAY_ICON_COLOR,
  // Always equal to `version` in this plugin's package.json (a test checks it).
  version: '8.1.0',
  description:
    'Deploy, redeploy, read logs and manage variables of Railway projects through the official Railway MCP server and GraphQL API.',
  summary:
    'One account is one workspace token (or an account token) pasted by hand; every tool runs with it. One resource is one environment of a project (`api/production`), so its owners sort production into a label of its own; a mission picks labels, each with its own rights; deploys and variable changes are permissions of their own.',
  manualRevocation:
    'Delete the token in Railway, signed in as the account that created it: Account settings, Tokens.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/railway.md',
  tools: railwayTools,
  toolTitles: railwayToolTitles,
  examples: railwayExamples,
  // A created project's environments are what a Railway account lists : they
  // are placed by the rules at once (ADR created-resources-join-the-mission).
  creatingTools: [TOOL.createProject],
  // Read from the call's answer: the mission that created it reaches it at once
  // (ADR created-resources-join-the-mission).
  createdResources: createdRailwayResources,
  dataModel: railwayDataModel,
  paths: railwayPaths,
  catalog: railwayCatalog.catalog,
  credential: railwayCredential,
  // Railway's agent takes a free-text request and acts with the whole
  // credential: no resource check can keep it off the project hosting the
  // gateway (SEC 2026-10-15 re-check M-1).
  unboundTools: {
    [TOOL.railwayAgent]:
      "Railway's agent acts on a free-text request with the whole credential, so it cannot be kept away from the project that hosts this gateway.",
  },
  // The gateway passes environments; the classifier reads their projects (`projectsOf`).
  classify: (tool, args, resources) => classifyRailway(tool, args, projectsOf(resources)),
  resourceTypes: railwayResourceTypes,
  actions: railwayActions,
  toolActions: railwayToolActions,
  parts: partsOfRailway,
  execute: executeRailway,
  discoverResources: discoverRailwayResources,
});

export default railwayPlugin;

export {
  SERVICE_ID,
  RAILWAY_AGENT_HINT,
  RAILWAY_GRAPHQL_URL,
  RAILWAY_MCP_SERVER,
  RAILWAY_MCP_URL,
  TOOL,
  TOOL_PREFIX,
  classifyRailway,
  discoverRailwayResources,
  environmentsOf,
  executeRailway,
  isProjectScopedTool,
  railwayCredential,
  railwayDataModel,
  railwayPaths,
  railwayTools,
  toUpstreamName,
};
export type { RailwayEnvironmentRef } from './call.ts';
export {
  ACCOUNT_RESOURCE,
  environmentResources,
  projectResources,
  projectsOf,
} from './environments.ts';
export { ACTION, partsOfRailway, railwayToolActions } from './parts.ts';
export { railwayResourceTypes } from './resource-types.ts';
export { ACCOUNT_REF, ACCOUNT_TYPE, ENVIRONMENT_TYPE, PROJECT_TYPE } from './identity.ts';
export { EXAMPLE_PROD, EXAMPLE_STAGING, railwayExamples } from './examples.ts';
export {
  explainMcpRefusal,
  probeRailwayToken,
  RAILWAY_TOKEN_FIELD,
  RAILWAY_TOKEN_KINDS,
  verifyRailwayToken,
} from './credential.ts';
export type { RailwayTokenKind, RailwayTokenProbe } from './credential.ts';
