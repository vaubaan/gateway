/**
 * The demo data and use cases of the template plugin (SDK 6, `definePluginDemo`; risk model
 * §4.6). The test kit replays every use case on the demo data and counts the calls of a busy
 * day per action: the default limits of `actions.yaml` are sized from them, with headroom
 * that shrinks as the action gets harder to undo. Invent every name; use the service's words.
 */
import { ACCOUNT_ROOT_REF, definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { ACCOUNT_TYPE, WORKSPACE_TYPE } from './resource-types.ts';

export const templateDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT_ROOT_REF, name: 'Acme' },
    {
      type: WORKSPACE_TYPE,
      ref: 'ws-stg',
      name: 'staging',
      parent: ACCOUNT_ROOT_REF,
      fields: { plan: 'team' },
    },
    {
      type: WORKSPACE_TYPE,
      ref: 'ws-prd',
      name: 'prod-main',
      parent: ACCOUNT_ROOT_REF,
      fields: { plan: 'team' },
    },
  ],
  useCases: [
    {
      id: 'tidy-the-widgets',
      title: 'Find stale widgets in staging and rename them',
      runsPerBusyDay: 10,
      calls: [
        { tool: TOOL.listWidgets, args: { workspace: 'ws-stg' } },
        { tool: TOOL.getWidget, args: { workspace: 'ws-stg', widget_id: 'w1' } },
        {
          tool: TOOL.updateWidget,
          args: { workspace: 'ws-stg', widget_id: 'w1', name: 'old: w1' },
        },
      ],
    },
    {
      id: 'remove-a-widget',
      title: 'Remove a widget nobody uses',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.getWidget, args: { workspace: 'ws-stg', widget_id: 'w2' } },
        { tool: TOOL.deleteWidget, args: { workspace: 'ws-stg', widget_id: 'w2' } },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default templateDemo;
