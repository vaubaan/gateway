/**
 * Representative calls of every tool (`ServicePlugin.examples`) : what the
 * plugin's tests run through the kit and the site classifies to show worked
 * calls. At least one per tool, none landing on the fallback.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';

export const EXAMPLE_PROD: Resource = {
  service: SERVICE_ID,
  ref: '12345',
  env: 'prod',
  displayName: 'Acme web',
};
export const EXAMPLE_STAGING: Resource = {
  service: SERVICE_ID,
  ref: '67890',
  env: 'staging',
  displayName: 'Acme web (staging)',
};

const ISSUE = '01890f5e-7b3a-4c2d-9e1f-0a1b2c3d4e5f';

export const posthogExamples: ToolSamples = samplesOn([EXAMPLE_PROD], {
  [TOOL.dashboardsGetAll]: [{ args: {} }, { args: { project: '12345', search: 'growth' } }],
  [TOOL.dashboardGet]: [
    { args: { id: 7 } },
    // A project the mission does not hold is refused.
    { args: { project: '67890', id: 7 }, expectDenied: true },
  ],
  [TOOL.insightsList]: [{ args: { limit: 20 } }],
  [TOOL.insightGet]: [{ args: { id: 42 } }],
  [TOOL.insightQuery]: [{ args: { id: 42 } }],
  [TOOL.featureFlagGetAll]: [{ args: { active: true } }],
  [TOOL.featureFlagGetDefinition]: [{ args: { id: 3 } }],
  [TOOL.experimentList]: [{ args: {} }],
  [TOOL.experimentGet]: [{ args: { id: 5 } }],
  [TOOL.annotationsList]: [{ args: {} }],
  [TOOL.errorIssuesList]: [{ args: { status: 'active', limit: 10 } }],
  [TOOL.errorIssue]: [{ args: { issueId: ISSUE } }],
  [TOOL.executeSql]: [{ args: { query: "select count() from events where event = '$pageview'" } }],
  [TOOL.insightCreate]: [
    {
      args: {
        name: 'Weekly signups',
        query: { kind: 'InsightVizNode', source: { kind: 'TrendsQuery', series: [] } },
      },
    },
  ],
  [TOOL.dashboardCreate]: [{ args: { name: 'Launch' } }],
  [TOOL.annotationCreate]: [
    { args: { content: 'Release 2.4', date_marker: '2026-12-01T09:00:00Z' } },
    // The scope is not an argument : an organization-wide annotation cannot be asked for.
    {
      args: { content: 'x', date_marker: '2026-12-01T09:00:00Z', scope: 'organization' },
      expectDenied: true,
    },
  ],
  [TOOL.createFeatureFlag]: [{ args: { key: 'new-checkout', active: false } }],
  [TOOL.updateFeatureFlag]: [{ args: { id: 3, active: true, version: 4 } }],
  [TOOL.featureFlagEnable]: [{ args: { id: 3 } }],
  [TOOL.featureFlagDisable]: [
    { args: { project: '67890', id: 3 }, resources: [EXAMPLE_PROD, EXAMPLE_STAGING] },
  ],
  [TOOL.deleteFeatureFlag]: [{ args: { id: 3 } }],
});
