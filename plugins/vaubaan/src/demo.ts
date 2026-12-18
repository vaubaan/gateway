/**
 * The demo data and use cases of the `vaubaan` plugin (SDK 6, `definePluginDemo`): what the
 * test kit replays to size the default limits (risk model §4.6). Invented: no real person.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { vaubaanExamples } from './examples.ts';
import { TOOL } from './identity.ts';
import { ACCOUNT_ROOT_REF } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE } from './resource-types.ts';

/** A call of a tool with the arguments of its first example. */
function call(tool: string): { tool: string; args: Readonly<Record<string, unknown>> } {
  const args = vaubaanExamples[tool]?.[0]?.args;
  if (args === undefined) throw new Error(`no example for ${tool}`);
  return { tool, args };
}

export const vaubaanDemo = definePluginDemo({
  resources: [{ type: ACCOUNT_TYPE, ref: ACCOUNT_ROOT_REF, name: 'ada@example.com' }],
  useCases: [
    {
      id: 'prepare-a-mission',
      title: 'Prepare a mission for a coding agent and issue it',
      runsPerBusyDay: 3,
      calls: [
        call(TOOL.listMyAccounts),
        call(TOOL.getCatalog),
        call(TOOL.previewMission),
        call(TOOL.issueMission),
      ],
    },
    {
      id: 'follow-my-missions',
      title: 'Check what the missions it prepared have left',
      runsPerBusyDay: 20,
      calls: [call(TOOL.listMyMissions)],
    },
    {
      id: 'widen-a-mission',
      title: 'Preview and apply a change to a mission it prepared',
      runsPerBusyDay: 2,
      calls: [call(TOOL.previewMission), call(TOOL.editMission)],
    },
    {
      id: 'close-a-task',
      title: 'Rename a finished mission, then stop it',
      runsPerBusyDay: 1,
      calls: [call(TOOL.renameMission), call(TOOL.revokeMission)],
    },
    {
      id: 'replace-a-leaked-key',
      title: 'Replace the key of a mission it prepared',
      runsPerBusyDay: 1,
      calls: [call(TOOL.rotateMissionToken)],
    },
    {
      id: 'hand-over-a-plugin',
      title: 'Upload a plugin it built and watch its state',
      runsPerBusyDay: 1,
      calls: [call(TOOL.uploadPlugin), call(TOOL.pluginStatus)],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default vaubaanDemo;
