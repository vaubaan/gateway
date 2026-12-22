/**
 * Representative calls of every tool (`ServicePlugin.examples`) : what the
 * plugin's tests run through the kit and the site classifies to show worked
 * calls. At least one per tool, none landing on the fallback.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import { PROJECT_TYPE } from './parts.ts';

export const EXAMPLE_PROD: Resource = {
  service: SERVICE_ID,
  type: PROJECT_TYPE,
  ref: '12345',
  env: 'prod',
  displayName: 'Acme web',
};
export const EXAMPLE_STAGING: Resource = {
  service: SERVICE_ID,
  type: PROJECT_TYPE,
  ref: '67890',
  env: 'staging',
  displayName: 'Acme web (staging)',
};

const ISSUE = '01890f5e-7b3a-4c2d-9e1f-0a1b2c3d4e5f';

export const posthogExamples: ToolSamples = samplesOn([EXAMPLE_PROD], {
  [TOOL.dashboardsGetAll]: [
    { args: { project: '12345' } },
    { args: { project: '12345', search: 'growth' } },
  ],
  [TOOL.dashboardGet]: [
    { args: { project: '12345', id: 7 } },
    // A project the mission does not hold is refused.
    { args: { project: '67890', id: 7 }, expectDenied: true },
  ],
  [TOOL.insightsList]: [{ args: { project: '12345', limit: 20 } }],
  [TOOL.insightGet]: [{ args: { project: '12345', id: 42 } }],
  [TOOL.insightQuery]: [{ args: { project: '12345', id: 42 } }],
  [TOOL.featureFlagGetAll]: [{ args: { project: '12345', active: true } }],
  [TOOL.featureFlagGetDefinition]: [{ args: { project: '12345', id: 3 } }],
  [TOOL.experimentList]: [{ args: { project: '12345' } }],
  [TOOL.experimentGet]: [{ args: { project: '12345', id: 5 } }],
  [TOOL.annotationsList]: [{ args: { project: '12345' } }],
  [TOOL.errorIssuesList]: [{ args: { project: '12345', status: 'active', limit: 10 } }],
  [TOOL.errorIssue]: [{ args: { project: '12345', issueId: ISSUE } }],
  [TOOL.executeSql]: [
    { args: { project: '12345', query: "select count() from events where event = '$pageview'" } },
  ],
  [TOOL.insightCreate]: [
    {
      args: {
        project: '12345',
        name: 'Weekly signups',
        query: { kind: 'InsightVizNode', source: { kind: 'TrendsQuery', series: [] } },
      },
    },
  ],
  [TOOL.dashboardCreate]: [{ args: { project: '12345', name: 'Launch' } }],
  [TOOL.annotationCreate]: [
    { args: { project: '12345', content: 'Release 2.4', date_marker: '2026-12-01T09:00:00Z' } },
    // The scope is not an argument : an organization-wide annotation cannot be asked for.
    {
      args: {
        project: '12345',
        content: 'x',
        date_marker: '2026-12-01T09:00:00Z',
        scope: 'organization',
      },
      expectDenied: true,
    },
  ],
  [TOOL.createFeatureFlag]: [{ args: { project: '12345', key: 'new-checkout', active: false } }],
  [TOOL.updateFeatureFlag]: [{ args: { project: '12345', id: 3, active: true, version: 4 } }],
  [TOOL.featureFlagEnable]: [{ args: { project: '12345', id: 3 } }],
  [TOOL.featureFlagDisable]: [
    { args: { project: '67890', id: 3 }, resources: [EXAMPLE_PROD, EXAMPLE_STAGING] },
  ],
  [TOOL.deleteFeatureFlag]: [{ args: { project: '12345', id: 3 } }],
});
