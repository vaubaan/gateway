/**
 * The demo data and use cases of the `posthog` plugin (SDK 6, `definePluginDemo`; risk model
 * §4.6). The test kit replays each use case on the demo data and counts the calls of a busy
 * day per action; the default limits of `actions.yaml` are sized from them
 * (docs/handbook/services/posthog.md, "Use cases and default limits"). Every name is invented.
 */
import { ACCOUNT_ROOT_REF, definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { ACCOUNT_TYPE, PROJECT_TYPE } from './parts.ts';

const PROD = '41001';
const STAGING = '41002';

export const posthogDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT_ROOT_REF, name: 'PostHog account' },
    { type: PROJECT_TYPE, ref: PROD, name: 'Lumen app', parent: ACCOUNT_ROOT_REF },
    { type: PROJECT_TYPE, ref: STAGING, name: 'Lumen app (staging)', parent: ACCOUNT_ROOT_REF },
  ],
  useCases: [
    {
      id: 'review-the-growth-dashboard',
      title: 'Open the growth dashboard and refresh its key insights',
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.dashboardsGetAll, args: { project: PROD, search: 'growth' } },
        { tool: TOOL.dashboardGet, args: { project: PROD, id: 12 } },
        { tool: TOOL.insightQuery, args: { project: PROD, id: 301 } },
        { tool: TOOL.insightQuery, args: { project: PROD, id: 302 } },
        { tool: TOOL.insightQuery, args: { project: PROD, id: 303 } },
      ],
    },
    {
      id: 'answer-a-question-in-sql',
      title: 'Answer a product question no saved insight answers, in SQL',
      runsPerBusyDay: 8,
      calls: [
        {
          tool: TOOL.executeSql,
          args: { project: PROD, query: "select count() from events where event = 'signup'" },
        },
        {
          tool: TOOL.executeSql,
          args: {
            project: PROD,
            query:
              "select properties.$browser, count() from events where event = 'signup' group by 1",
          },
        },
        { tool: TOOL.insightsList, args: { project: PROD, limit: 20 } },
      ],
    },
    {
      id: 'save-what-was-found',
      title: 'Save a finding as an insight on a new dashboard',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.dashboardCreate, args: { project: PROD, name: 'Signup funnel' } },
        {
          tool: TOOL.insightCreate,
          args: {
            project: PROD,
            name: 'Signups by browser',
            query: { kind: 'InsightVizNode', source: { kind: 'TrendsQuery', series: [] } },
          },
        },
        { tool: TOOL.insightGet, args: { project: PROD, id: 304 } },
      ],
    },
    {
      id: 'triage-new-errors',
      title: 'List the active errors and read the two worst',
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.errorIssuesList, args: { project: PROD, status: 'active', limit: 10 } },
        {
          tool: TOOL.errorIssue,
          args: { project: PROD, issueId: '01890f5e-7b3a-4c2d-9e1f-0a1b2c3d4e5f' },
        },
        {
          tool: TOOL.errorIssue,
          args: { project: PROD, issueId: '01890f5e-7b3a-4c2d-9e1f-0a1b2c3d4e60' },
        },
      ],
    },
    {
      id: 'mark-a-release',
      title: 'Mark a release on the charts',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.annotationsList, args: { project: PROD } },
        {
          tool: TOOL.annotationCreate,
          args: { project: PROD, content: 'Release 3.2', date_marker: '2026-12-18T09:00:00Z' },
        },
      ],
    },
    {
      id: 'check-an-experiment',
      title: 'Read how a running experiment does',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.experimentList, args: { project: PROD } },
        { tool: TOOL.experimentGet, args: { project: PROD, id: 7 } },
      ],
    },
    {
      id: 'roll-out-a-flag',
      title: 'Create a flag on staging, then widen it and switch it on',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.createFeatureFlag,
          args: { project: STAGING, key: 'new-checkout', active: false },
        },
        { tool: TOOL.featureFlagGetDefinition, args: { project: STAGING, id: 21 } },
        {
          tool: TOOL.updateFeatureFlag,
          args: {
            project: STAGING,
            id: 21,
            filters: { groups: [{ rollout_percentage: 50, properties: [] }] },
          },
        },
        { tool: TOOL.featureFlagEnable, args: { project: STAGING, id: 21 } },
      ],
    },
    {
      id: 'pull-a-flag-back',
      title: 'Switch off a flag that broke checkout',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.featureFlagGetAll, args: { project: PROD, active: true } },
        { tool: TOOL.featureFlagDisable, args: { project: PROD, id: 22 } },
      ],
    },
    {
      id: 'remove-a-dead-flag',
      title: 'Delete a flag no code reads any more',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.featureFlagGetDefinition, args: { project: PROD, id: 9 } },
        { tool: TOOL.deleteFeatureFlag, args: { project: PROD, id: 9 } },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default posthogDemo;
