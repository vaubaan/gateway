/**
 * Representative calls of every tool (`ServicePlugin.examples`) : the samples
 * the plugin's tests run through the kit (`assertPartsCoverage(plugin)` and
 * `assertIdentifiersRefused` read them) and the site splits when it builds, so
 * the public page shows the parts the split really gives (ADR
 * plugin-contract-and-credential-spec, amendment 2026-11-05).
 *
 * At least one per tool, realistic. Each names the mission resources it runs
 * on (`samplesOn` sets the default) : the site has no test fixtures. A sample
 * the split must decline says so (`expectDenied`).
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import { WORKSPACE_TYPE } from './resource-types.ts';

export const EXAMPLE_STAGING: Resource = {
  service: SERVICE_ID,
  type: WORKSPACE_TYPE,
  ref: 'ws-stg',
  displayName: 'Staging',
  // What discovery writes on a workspace: a refusal must tell none of it.
  fields: { plan: 'team' },
};
export const EXAMPLE_PROD: Resource = {
  service: SERVICE_ID,
  type: WORKSPACE_TYPE,
  ref: 'ws-prd',
  displayName: 'Prod',
  // What discovery writes on a workspace: a refusal must tell none of it.
  fields: { plan: 'team' },
};

export const templateExamples: ToolSamples = samplesOn([EXAMPLE_STAGING], {
  [TOOL.listWidgets]: [
    { args: { workspace: 'ws-stg' } },
    // A call that names no workspace is declined, even when the account holds only one.
    { args: {}, expectDenied: true },
  ],
  [TOOL.getWidget]: [
    { args: { workspace: 'ws-prd', widget_id: 'w1' }, resources: [EXAMPLE_STAGING, EXAMPLE_PROD] },
    // A workspace the mission does not hold is declined by the split.
    { args: { workspace: 'ws-prd', widget_id: 'w1' }, expectDenied: true },
  ],
  [TOOL.updateWidget]: [
    { args: { workspace: 'ws-stg', widget_id: 'w1', name: 'x' } },
    {
      args: { widget_id: 'w1', name: 'x' },
      resources: [EXAMPLE_STAGING, EXAMPLE_PROD],
      expectDenied: true,
    },
  ],
  [TOOL.deleteWidget]: [{ args: { workspace: 'ws-stg', widget_id: 'w1' } }],
});
