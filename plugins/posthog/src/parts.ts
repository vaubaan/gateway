/**
 * How the `posthog` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/posthog.md ; docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/posthog.md.
 *
 * Pure. The call is read once, by `readCall` (`call.ts`), the reader `execute` sends from;
 * each part is on the project the call runs in:
 *
 *   dashboards, insights, flags, experiments, annotations, errors read   posthog.read-analytics
 *   SQL over the project's events                                        posthog.read-events
 *   save an insight, a dashboard, an annotation                          posthog.analysis-write
 *   create, change, enable or disable a flag                             posthog.flag-write
 *   delete a flag                                                        + posthog.flag-delete
 *
 * Deleting a flag carries the flag write too, as the 5.x slices did: a label allowing only
 * the delete gains nothing the port did not give it before.
 */

import { declinedOf, type PartsOutcome, type Resource, type Slice } from '@vaubaan/plugin-sdk';

import { readCall } from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';

/** The root: the account itself, one personal API key. */
export const ACCOUNT_TYPE = 'account';
export const PROJECT_TYPE = 'project';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readAnalytics: a('read-analytics'),
  readEvents: a('read-events'),
  analysisWrite: a('analysis-write'),
  flagWrite: a('flag-write'),
  flagDelete: a('flag-delete'),
} as const;

/** The actions of one slice of the reader (`call.ts`): its entity, its verb leaf, R or W. */
function actionsOfSlice(slice: Slice): string[] {
  const names = slice.path.filter((s) => s.kind === 'name').map((s) => s.value);
  const entity = names[1];
  if (slice.action === 'R') return [entity === 'events' ? ACTION.readEvents : ACTION.readAnalytics];
  if (entity === 'flag') {
    return names[2] === 'delete' ? [ACTION.flagWrite, ACTION.flagDelete] : [ACTION.flagWrite];
  }
  return entity === 'insight' || entity === 'dashboard' || entity === 'annotation'
    ? [ACTION.analysisWrite]
    : [];
}

export function partsOfPosthog(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const call = readCall(tool, args, resources);
  if ('denied' in call) return declinedOf(call);
  const actions = new Set(call.slices.flatMap(actionsOfSlice));
  if (actions.size === 0) return { declined: `${tool}: no action of the plugin names this call` };
  return {
    parts: [...actions].map((action) => ({ type: PROJECT_TYPE, resource: call.project, action })),
  };
}

const ANALYTICS_READS = [
  TOOL.dashboardsGetAll,
  TOOL.dashboardGet,
  TOOL.insightsList,
  TOOL.insightGet,
  TOOL.insightQuery,
  TOOL.featureFlagGetAll,
  TOOL.featureFlagGetDefinition,
  TOOL.experimentList,
  TOOL.experimentGet,
  TOOL.annotationsList,
  TOOL.errorIssuesList,
  TOOL.errorIssue,
];

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const posthogToolActions: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(ANALYTICS_READS.map((tool) => [tool, [ACTION.readAnalytics]])),
  [TOOL.executeSql]: [ACTION.readEvents],
  [TOOL.insightCreate]: [ACTION.analysisWrite],
  [TOOL.dashboardCreate]: [ACTION.analysisWrite],
  [TOOL.annotationCreate]: [ACTION.analysisWrite],
  [TOOL.createFeatureFlag]: [ACTION.flagWrite],
  [TOOL.updateFeatureFlag]: [ACTION.flagWrite],
  [TOOL.featureFlagEnable]: [ACTION.flagWrite],
  [TOOL.featureFlagDisable]: [ACTION.flagWrite],
  [TOOL.deleteFeatureFlag]: [ACTION.flagWrite, ACTION.flagDelete],
};
