/**
 * MCP tools of the `posthog` service : PostHog's own MCP tool names,
 * prefixed `posthog__`, each calling one route of PostHog's REST API.
 *
 * ADR      : docs/decisions/posthog-tools-from-the-rest-api.md.
 * Handbook : docs/handbook/services/posthog.md.
 *
 * Every tool takes `project`, the numeric id of one of the mission's
 * projects ; it may be omitted when the mission holds exactly one. The
 * schemas declare only what `call.ts` reads : an argument not declared here
 * is refused.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';

const project = {
  project: {
    type: 'string',
    description:
      'Numeric id of a PostHog project of the mission. May be omitted when the mission holds one project.',
  },
};

const id = (what: string) => ({
  id: { type: 'integer', description: `Numeric id of the ${what}.` },
});

const page = {
  search: { type: 'string', description: 'Text to search for in names.' },
  limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Page size (1 to 100).' },
  offset: { type: 'integer', minimum: 0, description: 'How many results to skip.' },
};

const version = {
  version: {
    type: 'integer',
    minimum: 0,
    description:
      "The flag's `version` from your latest read; PostHog requires it once a flag has been edited, to refuse a stale change.",
  },
};

function tool(
  name: string,
  description: string,
  properties: Readonly<Record<string, unknown>>,
  required: readonly string[] = [],
): McpToolDeclaration {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties: { ...project, ...properties },
      ...(required.length > 0 ? { required: [...required] } : {}),
    },
  };
}

export const posthogTools: readonly McpToolDeclaration[] = [
  tool(TOOL.dashboardsGetAll, 'List the dashboards of a PostHog project.', page),
  tool(
    TOOL.dashboardGet,
    'Read one dashboard: its tiles, insight ids and layout. Insight results are not included: use insight-query for them.',
    id('dashboard'),
    ['id'],
  ),
  tool(TOOL.insightsList, 'List the saved insights of a PostHog project.', page),
  tool(TOOL.insightGet, 'Read one insight: its name, description and query.', id('insight'), [
    'id',
  ]),
  tool(
    TOOL.insightQuery,
    "Run a saved insight and return its result, computed now when PostHog's cache is stale.",
    id('insight'),
    ['id'],
  ),
  tool(TOOL.featureFlagGetAll, 'List the feature flags of a PostHog project.', {
    ...page,
    active: { type: 'boolean', description: 'Only active (true) or inactive (false) flags.' },
  }),
  tool(
    TOOL.featureFlagGetDefinition,
    'Read one feature flag: its key, release conditions, variants and version.',
    id('feature flag'),
    ['id'],
  ),
  tool(TOOL.experimentList, 'List the experiments of a PostHog project.', page),
  tool(TOOL.experimentGet, 'Read one experiment: its flag, metrics and dates.', id('experiment'), [
    'id',
  ]),
  tool(TOOL.annotationsList, 'List the annotations of a PostHog project.', page),
  tool(TOOL.errorIssuesList, 'List the error tracking issues of a PostHog project.', {
    status: {
      type: 'string',
      description: 'Issue status: active (the default), resolved, suppressed, archived or all.',
    },
    searchQuery: {
      type: 'string',
      description: 'Text to search in exception types, values and stack frames.',
    },
    orderBy: {
      type: 'string',
      description: 'occurrences (the default), last_seen, first_seen, users or sessions.',
    },
    limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Page size (1 to 100).' },
    offset: { type: 'integer', minimum: 0, description: 'How many issues to skip.' },
  }),
  tool(
    TOOL.errorIssue,
    'Read one error tracking issue: its exception, occurrences and the users it reached.',
    { issueId: { type: 'string', description: 'UUID of the error tracking issue.' } },
    ['issueId'],
  ),
  tool(
    TOOL.executeSql,
    "Run a SQL (HogQL) query over the project's events, persons and sessions. Results can hold your users' personal data.",
    {
      query: {
        type: 'string',
        description: 'The HogQL query, for example `select count() from events`.',
      },
    },
    ['query'],
  ),
  tool(
    TOOL.insightCreate,
    'Save a new insight in the project.',
    {
      name: { type: 'string', description: 'Name of the insight.' },
      description: { type: 'string', description: 'What the insight shows.' },
      query: {
        type: 'object',
        description:
          'The insight query, as PostHog defines it (for example `{"kind": "InsightVizNode", "source": {"kind": "TrendsQuery", …}}`).',
      },
    },
    ['name', 'query'],
  ),
  tool(
    TOOL.dashboardCreate,
    'Create an empty dashboard in the project.',
    {
      name: { type: 'string', description: 'Name of the dashboard.' },
      description: { type: 'string', description: 'What the dashboard is for.' },
      pinned: { type: 'boolean', description: 'Pin it in the dashboard list.' },
    },
    ['name'],
  ),
  tool(
    TOOL.annotationCreate,
    "Add an annotation to the project's charts, or to one insight.",
    {
      content: { type: 'string', description: 'Text of the annotation.' },
      date_marker: {
        type: 'string',
        description: 'When it happened, as an ISO 8601 date and time.',
      },
      dashboard_item: {
        type: 'integer',
        description: 'Numeric id of an insight to attach it to; the whole project when omitted.',
      },
    },
    ['content', 'date_marker'],
  ),
  tool(
    TOOL.createFeatureFlag,
    "Create a feature flag. When active with release conditions, it changes what the product's users get at once.",
    {
      key: {
        type: 'string',
        description: 'The flag key the code reads: letters, digits, - and _.',
      },
      name: { type: 'string', description: 'What the flag is for.' },
      filters: {
        type: 'object',
        description: 'Release conditions, variants and payloads, as PostHog defines them.',
      },
      active: { type: 'boolean', description: 'Whether the flag is on.' },
    },
    ['key'],
  ),
  tool(
    TOOL.updateFeatureFlag,
    "Change a feature flag's name, release conditions or state. Changes what the product's users get at once.",
    {
      ...id('feature flag'),
      name: { type: 'string', description: 'What the flag is for.' },
      filters: {
        type: 'object',
        description: 'Release conditions, variants and payloads, as PostHog defines them.',
      },
      active: { type: 'boolean', description: 'Whether the flag is on.' },
      ...version,
    },
    ['id'],
  ),
  tool(
    TOOL.featureFlagEnable,
    'Turn a feature flag on, with its current release conditions.',
    { ...id('feature flag'), ...version },
    ['id'],
  ),
  tool(
    TOOL.featureFlagDisable,
    'Turn a feature flag off for everyone.',
    { ...id('feature flag'), ...version },
    ['id'],
  ),
  tool(
    TOOL.deleteFeatureFlag,
    'Delete a feature flag. Code that still reads it gets nothing.',
    { ...id('feature flag'), ...version },
    ['id'],
  ),
];

/**
 * What each tool does, in a few words a person reads at a glance
 * (`ServicePlugin.toolTitles`). For people only : never part of `tools/list`.
 */
export const posthogToolTitles: Readonly<Record<string, string>> = {
  [TOOL.dashboardsGetAll]: 'List dashboards',
  [TOOL.dashboardGet]: 'Read a dashboard',
  [TOOL.insightsList]: 'List insights',
  [TOOL.insightGet]: 'Read an insight',
  [TOOL.insightQuery]: 'Run an insight',
  [TOOL.featureFlagGetAll]: 'List feature flags',
  [TOOL.featureFlagGetDefinition]: 'Read a feature flag',
  [TOOL.experimentList]: 'List experiments',
  [TOOL.experimentGet]: 'Read an experiment',
  [TOOL.annotationsList]: 'List annotations',
  [TOOL.errorIssuesList]: 'List error issues',
  [TOOL.errorIssue]: 'Read an error issue',
  [TOOL.executeSql]: 'Query events in SQL',
  [TOOL.insightCreate]: 'Save an insight',
  [TOOL.dashboardCreate]: 'Create a dashboard',
  [TOOL.annotationCreate]: 'Add an annotation',
  [TOOL.createFeatureFlag]: 'Create a feature flag',
  [TOOL.updateFeatureFlag]: 'Change a feature flag',
  [TOOL.featureFlagEnable]: 'Turn a feature flag on',
  [TOOL.featureFlagDisable]: 'Turn a feature flag off',
  [TOOL.deleteFeatureFlag]: 'Delete a feature flag',
};
