/**
 * The demo data and use cases of the `miro` plugin (SDK 6, `definePluginDemo`): what the test
 * kit replays to size the default limits (risk model §4.6; the rule of the margin is in the
 * handbook). Invented: no real person, company or board.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { BOARD_TYPE, TEAM_TYPE, TOOL } from './identity.ts';

const TEAM = '3458764600000000001';
const WORKSHOP = 'uXjVKq3Lm0A~';
const RETRO = 'uXjVNs8Rt2Q~';
const ITEM = '3458764600000000101';
const COMMENT = '3458764600000000201';
const svg = (text: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg"><rect width="120" height="60"/><text>${text}</text></svg>`;
const on = (board: string, tool: string, args: Readonly<Record<string, unknown>> = {}) => ({
  tool,
  args: { board, ...args },
});

export const miroDemo = definePluginDemo({
  resources: [
    { type: TEAM_TYPE, ref: TEAM, name: 'Northwind Design' },
    { type: BOARD_TYPE, ref: WORKSHOP, name: 'workshop-onboarding-flow', parent: TEAM },
    { type: BOARD_TYPE, ref: RETRO, name: 'Sprint 42 retro', parent: TEAM },
  ],
  useCases: [
    {
      id: 'sketch-a-flow',
      title: 'Read a board, load the diagram guide, draw a flow, check it and adjust it',
      runsPerBusyDay: 15,
      calls: [
        { tool: TOOL.listBoards, args: {} },
        on(WORKSHOP, TOOL.canvasSearch, { result_mode: 'overview' }),
        {
          tool: TOOL.canvasFormatSkill,
          args: { format_name: 'diagramming', notation: 'flowchart' },
        },
        on(WORKSHOP, TOOL.canvasCreateFromSvg, { svg: svg('Sign up') }),
        on(WORKSHOP, TOOL.canvasReadAsSvg, { item_id: ITEM }),
        on(WORKSHOP, TOOL.canvasUpdateFromSvg, { item_id: ITEM, svg: svg('Sign up, then verify') }),
        on(WORKSHOP, TOOL.canvasReadAsSvg, { item_id: ITEM }),
      ],
    },
    {
      id: 'sort-sticky-notes',
      title: 'Read the sticky notes of a retro and group them into a table',
      runsPerBusyDay: 4,
      calls: [
        on(RETRO, TOOL.canvasSearch, { result_mode: 'matches', patterns: ['blocker'] }),
        on(RETRO, TOOL.tableCreate, {
          table_title: 'Actions',
          columns: [{ column_type: 'text', column_title: 'Action' }],
        }),
        on(RETRO, TOOL.tableSyncRows, {
          item_id: ITEM,
          rows: [{ cells: [{ columnTitle: 'Action', value: 'Fix the flaky deploy' }] }],
        }),
        on(RETRO, TOOL.tableListRows, { item_id: ITEM, limit: 50 }),
        on(RETRO, TOOL.tableUpdateView, {
          item_id: ITEM,
          layout: 'kanban',
          group_by_column: 'Action',
        }),
      ],
    },
    {
      id: 'answer-comments',
      title: 'Read the open comments of a board, reply and resolve them',
      runsPerBusyDay: 12,
      calls: [
        on(WORKSHOP, TOOL.commentListComments, { resolved: false, limit: 20 }),
        on(WORKSHOP, TOOL.commentReply, { comment_id: COMMENT, content: 'Moved it to step 2.' }),
        on(WORKSHOP, TOOL.commentResolve, { comment_id: COMMENT, resolved: true }),
        on(WORKSHOP, TOOL.commentCreate, {
          item_id: ITEM,
          content: 'Is this still needed?',
          x: 0,
          y: 0,
        }),
      ],
    },
    {
      id: 'mock-up-a-screen',
      title: 'Read a prototype and add a screen, with an image',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.canvasComposerSkill, args: {} },
        on(WORKSHOP, TOOL.prototypeRead),
        on(WORKSHOP, TOOL.prototypeCreate, {
          html_contents: ['<p>Welcome</p>'],
          device_type: 'mobile',
        }),
        on(WORKSHOP, TOOL.imageCreate, {
          image_url: 'https://example.com/hero.png',
          title: 'Hero',
        }),
        on(WORKSHOP, TOOL.imageGetUrl, { item_id: ITEM }),
        on(WORKSHOP, TOOL.imageGetData, { item_id: ITEM }),
        on(WORKSHOP, TOOL.tableUpdateHistory, { item_id: ITEM, row_id: '3' }),
      ],
    },
    {
      id: 'open-a-workshop-board',
      title: 'Create a board for a workshop, name it, and share it with a guest',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.boardCreate,
          args: { name: 'workshop-pricing', description: 'Pricing workshop' },
        },
        on(WORKSHOP, TOOL.boardGetSpace),
        on(WORKSHOP, TOOL.boardUpdateMetadata, { title: 'workshop-pricing — final' }),
        on(WORKSHOP, TOOL.contentItemListRoles, { limit: 50 }),
        on(WORKSHOP, TOOL.boardShare, {
          subject_id: 'guest@example.com',
          subject_type: 'user',
          role: 'viewer',
        }),
        on(WORKSHOP, TOOL.boardRoleUpdate, {
          subject_id: '3074457350000000001',
          subject_type: 'user',
          role: 'editor',
        }),
      ],
    },
    {
      id: 'record-a-walkthrough',
      title: 'Record a narrated walkthrough of a finished board',
      runsPerBusyDay: 1,
      calls: [
        on(WORKSHOP, TOOL.createBoardcast, {
          screens: [{ x: 0, y: 0, text: 'Here is the onboarding flow, step by step.' }],
        }),
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default miroDemo;
