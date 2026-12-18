/**
 * The demo data and use cases of the `asana` plugin (SDK 6, `definePluginDemo`): what the
 * test kit replays to size the default limits (risk model §4.6; the rule of the margin is in
 * the handbook). Invented: no real person, company or project.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, PROJECT_TYPE, TOOL, WORKSPACE_TYPE } from './identity.ts';

const ME = '1209000000000001';
const WORKSPACE = '1209000000000010';
const WEBSITE = '1209000000000101';
const ONBOARDING = '1209000000000102';
const SECTION = '1209000000000201';
const TASK = '1209000000000301';
const DUPLICATE = '1209000000000302';
const ASSIGNEE = '1209000000000002';

const onWebsite = (tool: string, args: Readonly<Record<string, unknown>> = {}) => ({
  tool,
  args: { project: WEBSITE, ...args },
});

export const asanaDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ME, name: 'Maya Ortiz' },
    { type: WORKSPACE_TYPE, ref: WORKSPACE, name: 'Northwind', parent: ME },
    {
      type: PROJECT_TYPE,
      ref: WEBSITE,
      name: 'Marketing / Website relaunch',
      parent: WORKSPACE,
      fields: { team: 'Marketing' },
    },
    {
      type: PROJECT_TYPE,
      ref: ONBOARDING,
      name: 'Delivery / client-fabrikam onboarding',
      parent: WORKSPACE,
      fields: { team: 'Delivery' },
    },
  ],
  useCases: [
    {
      id: 'plan-the-day',
      title: 'See the projects of the mission, what is open in each, what is due',
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.listProjects, args: {} },
        onWebsite(TOOL.listTasks, { completed_since: 'now', limit: 50 }),
        { tool: TOOL.listTasks, args: { project: ONBOARDING, completed_since: 'now' } },
        onWebsite(TOOL.searchTasks, { text: 'launch', completed: false, assignee: 'me' }),
      ],
    },
    {
      id: 'move-a-task-along',
      title: 'Read a task and its thread, answer, and mark it done or reassign it',
      runsPerBusyDay: 40,
      calls: [
        onWebsite(TOOL.getTask, { task_gid: TASK }),
        onWebsite(TOOL.listComments, { task_gid: TASK }),
        onWebsite(TOOL.addComment, { task_gid: TASK, text: 'Done on staging, see the preview.' }),
        onWebsite(TOOL.updateTask, { task_gid: TASK, completed: true }),
      ],
    },
    {
      id: 'break-down-a-feature',
      title: 'Read a project’s sections and split a feature into tasks and subtasks',
      runsPerBusyDay: 4,
      calls: [
        onWebsite(TOOL.getProject),
        onWebsite(TOOL.listSections),
        onWebsite(TOOL.createTask, { name: 'Hero section copy', section: SECTION }),
        onWebsite(TOOL.createTask, {
          name: 'Hero section design',
          section: SECTION,
          assignee: ASSIGNEE,
          due_on: '2027-01-15',
        }),
        onWebsite(TOOL.createTask, { name: 'Pick the photos', parent: TASK }),
        onWebsite(TOOL.createTask, { name: 'Check the contrast', parent: TASK }),
      ],
    },
    {
      id: 'rewrite-a-brief',
      title: 'Rewrite the description of a task after a meeting',
      runsPerBusyDay: 5,
      calls: [
        onWebsite(TOOL.getTask, { task_gid: TASK }),
        onWebsite(TOOL.updateTask, {
          task_gid: TASK,
          notes: 'Scope after the review: hero, pricing, footer.',
        }),
      ],
    },
    {
      id: 'remove-duplicates',
      title: 'Find tasks entered twice and delete the copies',
      runsPerBusyDay: 2,
      calls: [
        onWebsite(TOOL.searchTasks, { text: 'Hero section copy' }),
        onWebsite(TOOL.deleteTask, { task_gid: DUPLICATE }),
        onWebsite(TOOL.deleteTask, { task_gid: TASK }),
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default asanaDemo;
