/**
 * `@vaubaan/plugin-vercel` — the Vercel plugin.
 *
 * Spec     : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADR      : docs/decisions/plugin-contract-and-credential-spec.md.
 * Handbook : docs/handbook/services/vercel.md ; guide : plugins/README.md.
 *
 * The plugin imports `@vaubaan/plugin-sdk` only. `definePlugin` validates the
 * definition at import time ; the YAML actions are loaded here, once, when the
 * module is first imported (that is, at gateway boot).
 */

import { catalogPathNextTo, definePlugin, loadActionsYaml } from '@vaubaan/plugin-sdk';

import { unboundToolDenial, VERCEL_ENVS, type VercelEnv } from './call.ts';
import {
  vercelAuth,
  vercelCredential,
  verifyVercelToken,
  VERCEL_TEAM_ID_PATTERN,
  VERCEL_TOKENS_URL,
} from './credential.ts';
import { partsOfVercel, vercelToolActions } from './parts.ts';
import { vercelResourceTypes } from './resource-types.ts';
import { DISCOVERY_MAX_PAGES, DISCOVERY_PAGE_SIZE, discoverVercelResources } from './discovery.ts';
import { executeVercel } from './execute.ts';
import { VERCEL_ICON, VERCEL_ICON_COLOR } from './icon.ts';
import {
  SERVICE_ID,
  TOOL,
  VERCEL_API_BASE,
  VERCEL_MCP_SERVER,
  VERCEL_MCP_URL,
} from './identity.ts';
import { vercelToolTitles } from './tool-titles.ts';
import { UNBOUND_TOOLS, vercelTools } from './tools.ts';
import { vercelExamples } from './examples.ts';

// SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts): the actions sit next to
// this module ; `catalogPathNextTo` keeps the path a filesystem path the bundler leaves alone
// (docs/handbook/plugin-sdk.md).
export const vercelActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  vercelResourceTypes,
);

export const vercelPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Vercel',
  icon: VERCEL_ICON,
  iconColor: VERCEL_ICON_COLOR,
  version: '6.1.0',
  description:
    'Runtime hosting plane — projects, deployments, logs, env vars, custom domains, firewall, preview comments.',
  summary:
    "One account is one Vercel access token pinned to a team; one resource is one project of that team. The environment is not a label you set: Vercel's own production, preview and development environments are read from each call, so the same project can run freely on preview and ask first on production.",
  manualRevocation: 'Delete the access token in your Vercel account settings, under Tokens.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/vercel.md',
  tools: vercelTools,
  toolTitles: vercelToolTitles,
  // The toolbar thread tools: a thread cannot be bound to a project of the mission.
  excludedTools: Object.fromEntries(
    [...UNBOUND_TOOLS].map((tool) => [tool, unboundToolDenial(tool)]),
  ),
  examples: vercelExamples,
  credential: vercelCredential,
  resourceTypes: vercelResourceTypes,
  actions: vercelActions,
  toolActions: vercelToolActions,
  parts: partsOfVercel,
  execute: executeVercel,
  discoverResources: discoverVercelResources,
});

export default vercelPlugin;

export { PROJECT_ID_MISSING } from './call.ts';
export {
  discoverVercelResources,
  executeVercel,
  vercelAuth,
  vercelCredential,
  verifyVercelToken,
  vercelTools,
  DISCOVERY_MAX_PAGES,
  DISCOVERY_PAGE_SIZE,
  SERVICE_ID,
  TOOL,
  VERCEL_API_BASE,
  VERCEL_ENVS,
  VERCEL_MCP_SERVER,
  VERCEL_MCP_URL,
  VERCEL_TEAM_ID_PATTERN,
  VERCEL_TOKENS_URL,
  type VercelEnv,
};
export { EXAMPLE_PROJECT, EXAMPLE_TEAM, vercelExamples } from './examples.ts';
export {
  ACTION,
  ENVIRONMENT_NAME,
  environmentRefOf,
  partsOfVercel,
  vercelToolActions,
} from './parts.ts';
export { vercelResourceTypes } from './resource-types.ts';
export { ENVIRONMENT_TYPE, PROJECT_TYPE, TEAM_TYPE } from './identity.ts';
