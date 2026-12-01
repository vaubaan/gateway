/**
 * Identity of the `posthog` service — the one place its ids are written.
 *
 * The plugin id, the data-model service, the tool names, the resources
 * `discoverResources` returns and the credential fields are derived from
 * this module. `service:` and the ids of `risk-catalog.yaml`, and the package
 * name in `package.json`, are the other places the id is written.
 *
 * ADR : docs/decisions/posthog-tools-from-the-rest-api.md — the tools call
 * PostHog's REST API, under the names of PostHog's own MCP tools.
 */

import { toolPrefixFor } from '@vaubaan/plugin-sdk';

/** The service id. */
export const SERVICE_ID = 'posthog';

/** Name of the secret field of the `api-key` credential : the personal API key. */
export const API_KEY_FIELD = 'api_key';

/** Name of the field holding the cloud region the key belongs to (`us` or `eu`). */
export const REGION_FIELD = 'region';

/**
 * The private API host of each PostHog Cloud region ("API overview", read
 * 2026-12-01) : a key works in its own region only.
 */
export const REGION_HOSTS = {
  us: 'https://us.posthog.com',
  eu: 'https://eu.posthog.com',
} as const;

export type Region = keyof typeof REGION_HOSTS;

/** `posthog__` : prepended to PostHog's own MCP tool names. */
export const TOOL_PREFIX = toolPrefixFor(SERVICE_ID);

/**
 * The tool names : PostHog's MCP tool names (its `tool-definitions.json`),
 * prefixed. Declared in `tools.ts`, read in `call.ts`.
 */
export const TOOL = {
  dashboardsGetAll: `${TOOL_PREFIX}dashboards-get-all`,
  dashboardGet: `${TOOL_PREFIX}dashboard-get`,
  insightsList: `${TOOL_PREFIX}insights-list`,
  insightGet: `${TOOL_PREFIX}insight-get`,
  insightQuery: `${TOOL_PREFIX}insight-query`,
  featureFlagGetAll: `${TOOL_PREFIX}feature-flag-get-all`,
  featureFlagGetDefinition: `${TOOL_PREFIX}feature-flag-get-definition`,
  experimentList: `${TOOL_PREFIX}experiment-list`,
  experimentGet: `${TOOL_PREFIX}experiment-get`,
  annotationsList: `${TOOL_PREFIX}annotations-list`,
  errorIssuesList: `${TOOL_PREFIX}query-error-tracking-issues-list`,
  errorIssue: `${TOOL_PREFIX}query-error-tracking-issue`,
  executeSql: `${TOOL_PREFIX}execute-sql`,
  insightCreate: `${TOOL_PREFIX}insight-create`,
  dashboardCreate: `${TOOL_PREFIX}dashboard-create`,
  annotationCreate: `${TOOL_PREFIX}annotation-create`,
  createFeatureFlag: `${TOOL_PREFIX}create-feature-flag`,
  updateFeatureFlag: `${TOOL_PREFIX}update-feature-flag`,
  featureFlagEnable: `${TOOL_PREFIX}feature-flag-enable`,
  featureFlagDisable: `${TOOL_PREFIX}feature-flag-disable`,
  deleteFeatureFlag: `${TOOL_PREFIX}delete-feature-flag`,
} as const;
