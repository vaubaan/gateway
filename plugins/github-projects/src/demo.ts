/**
 * The demo data and use cases of the `github-projects` plugin (SDK 6, `definePluginDemo`):
 * what the test kit replays to size the default limits (risk model §4.6). Invented: the
 * roadmap board of Nordwind, a small team building a weather app; no real organization.
 *
 * A busy day, a heavy working day rather than an average one, is one agent keeping one board
 * in step with the work: new issues triaged onto
 * it, cards moved as pull requests open and merge, the board read for a stand-up, a stale
 * card or two removed, a view now and then.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { PROJECT_TYPE } from './parts.ts';

const project = 'nordwind/3';
/** The board's Status field, and its "In progress" option. */
const STATUS = 4101;
const IN_PROGRESS = '61e4505c';

export const githubProjectsDemo = definePluginDemo({
  resources: [{ type: PROJECT_TYPE, ref: project, name: 'Roadmap' }],
  useCases: [
    {
      id: 'triage-new-issues',
      title: 'Add a draft card for a new issue and set its status and iteration',
      runsPerBusyDay: 10,
      calls: [
        { tool: TOOL.listProjectFields, args: { project } },
        {
          // A draft only (P924): the issue itself is not added, its repository cannot be judged.
          tool: TOOL.addProjectItem,
          args: { project, title: 'Radar tiles lag (nordwind/forecast#214)' },
        },
        {
          tool: TOOL.updateProjectItem,
          args: {
            project,
            item_id: '5521',
            fields: [
              { id: STATUS, value: 'f75ad846' },
              { id: 4102, value: 'c3a1' },
            ],
          },
        },
      ],
    },
    {
      id: 'move-a-card',
      title: 'Move the card of a pull request as it opens, then merges',
      runsPerBusyDay: 20,
      calls: [
        { tool: TOOL.listProjectItems, args: { project, q: 'is:pr is:open' } },
        { tool: TOOL.getProjectItem, args: { project, item_id: '5498', fields: [STATUS] } },
        {
          tool: TOOL.updateProjectItem,
          args: { project, item_id: '5498', fields: [{ id: STATUS, value: IN_PROGRESS }] },
        },
      ],
    },
    {
      id: 'prepare-the-stand-up',
      title: "Read the current iteration's view for the stand-up",
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.getProject, args: { project } },
        { tool: TOOL.listProjectViewItems, args: { project, view_number: '2', per_page: 100 } },
      ],
    },
    {
      id: 'note-a-follow-up',
      title: 'Write a draft card for a follow-up found while working',
      runsPerBusyDay: 5,
      calls: [
        {
          tool: TOOL.addProjectDraft,
          args: { project, title: 'Cache the radar tiles', body: 'Seen while fixing #214.' },
        },
      ],
    },
    {
      id: 'clear-stale-cards',
      title: 'Remove a duplicate card from the board',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.getProjectItem, args: { project, item_id: '5310' } },
        { tool: TOOL.deleteProjectItem, args: { project, item_id: '5310' } },
      ],
    },
    {
      id: 'add-a-view',
      title: 'Add a field and a board view for a new kind of work',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.createProjectField,
          args: {
            project,
            name: 'Platform',
            data_type: 'single_select',
            single_select_options: [
              { name: 'iOS', color: 'BLUE', description: '' },
              { name: 'Android', color: 'GREEN', description: '' },
            ],
          },
        },
        {
          tool: TOOL.createProjectView,
          args: { project, name: 'By platform', layout: 'board', vertical_group_by: [4103] },
        },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default githubProjectsDemo;
