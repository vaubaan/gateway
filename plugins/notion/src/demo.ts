/**
 * The demo data and use cases of the `notion` plugin (SDK 6, `definePluginDemo`): what the
 * test kit replays to size the default limits (risk model §4.6; the rule of the margin is in
 * the handbook). Invented: no real person, company or page.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { PRIVATE_REF, SPACE_TYPE, TOOL, WORKSPACE_TYPE } from './identity.ts';

const id = (digit: string) =>
  `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;

const WORKSPACE = id('a');
const PRODUCT = id('b');
const OPERATIONS = id('c');
const ROADMAP = id('1');
const MEETINGS = id('2');
const SPEC = id('3');
const DRAFT = id('4');
const ARCHIVE = id('5');
const BUGS = id('6');
const BUGS_SOURCE = `collection://${id('7')}`;
const DISCUSSION = id('8');
const COMMENT = id('9');
const page = (ref: string) => `https://app.notion.com/p/${ref.replaceAll('-', '')}`;
const DOCS = { tool: TOOL.fetch, args: { id: 'notion://docs/enhanced-markdown-spec' } };

const inProduct = (tool: string, args: Readonly<Record<string, unknown>> = {}) => ({
  tool,
  args: { space: PRODUCT, ...args },
});

export const notionDemo = definePluginDemo({
  resources: [
    { type: WORKSPACE_TYPE, ref: WORKSPACE, name: 'Northwind' },
    { type: SPACE_TYPE, ref: PRODUCT, name: 'Product', parent: WORKSPACE },
    { type: SPACE_TYPE, ref: OPERATIONS, name: 'Operations', parent: WORKSPACE },
    { type: SPACE_TYPE, ref: PRIVATE_REF, name: 'Private', parent: WORKSPACE },
  ],
  useCases: [
    {
      id: 'find-your-way',
      title: 'See which spaces the mission holds and read how Notion wants pages written',
      runsPerBusyDay: 4,
      calls: [{ tool: TOOL.listSpaces, args: {} }, DOCS],
    },
    {
      id: 'research-a-topic',
      title: 'Search the spaces and read the pages that answer a question',
      runsPerBusyDay: 25,
      calls: [
        inProduct(TOOL.search, { query: 'pricing' }),
        { tool: TOOL.search, args: { space: OPERATIONS, query: 'pricing' } },
        inProduct(TOOL.fetch, { id: page(ROADMAP) }),
        inProduct(TOOL.fetch, { id: page(SPEC) }),
        { tool: TOOL.fetch, args: { space: OPERATIONS, id: page(ARCHIVE) } },
        inProduct(TOOL.search, { query: 'pricing decision' }),
        inProduct(TOOL.fetch, { id: page(MEETINGS) }),
      ],
    },
    {
      id: 'answer-from-a-database',
      title: 'Read the rows of a tracker to answer a question about it',
      runsPerBusyDay: 10,
      calls: [
        inProduct(TOOL.fetch, { id: page(BUGS) }),
        inProduct(TOOL.queryDataSources, {
          database: BUGS,
          data: { mode: 'rows', data_source_url: BUGS_SOURCE, limit: 50 },
        }),
        inProduct(TOOL.queryDataSources, {
          database: BUGS,
          data: {
            mode: 'sql',
            data_source_urls: [BUGS_SOURCE],
            query: `SELECT * FROM "${BUGS_SOURCE}" WHERE "Status" = 'Open'`,
          },
        }),
      ],
    },
    {
      id: 'follow-the-discussions',
      title: 'Read the comments of a page and answer the open discussion',
      runsPerBusyDay: 12,
      calls: [
        inProduct(TOOL.getComments, { page_id: SPEC }),
        inProduct(TOOL.createComment, {
          page_id: SPEC,
          discussion_id: DISCUSSION,
          rich_text: [{ text: { content: 'Agreed, the limit goes in v2.' } }],
        }),
      ],
    },
    {
      id: 'close-a-discussion',
      title: 'Correct a comment and resolve the discussion once settled',
      runsPerBusyDay: 4,
      calls: [
        inProduct(TOOL.updateComment, { page: SPEC, comment_id: COMMENT, markdown: 'v2, not v3.' }),
        inProduct(TOOL.setDiscussionResolved, {
          page: SPEC,
          discussion_id: DISCUSSION,
          resolved: true,
        }),
      ],
    },
    {
      id: 'write-meeting-notes',
      title: 'Write the notes of a meeting under the meetings page and fill them in',
      runsPerBusyDay: 6,
      calls: [
        DOCS,
        inProduct(TOOL.createPages, {
          parent: { page_id: MEETINGS },
          pages: [{ properties: { title: 'Weekly product sync' } }],
        }),
        inProduct(TOOL.updatePage, {
          page_id: DRAFT,
          command: 'update_properties',
          properties: { Date: '2027-01-14' },
        }),
      ],
    },
    {
      id: 'keep-a-doc-current',
      title: 'Read a spec and bring two of its sections up to date',
      runsPerBusyDay: 10,
      calls: [
        inProduct(TOOL.fetch, { id: page(SPEC) }),
        inProduct(TOOL.updatePage, {
          page_id: SPEC,
          command: 'update_properties',
          properties: { Status: 'In review' },
        }),
        inProduct(TOOL.updatePage, {
          page_id: SPEC,
          command: 'update_properties',
          properties: { Owner: 'Product' },
        }),
      ],
    },
    {
      id: 'log-bugs',
      title: 'Add the bugs of a test session to the tracker',
      runsPerBusyDay: 5,
      calls: [
        inProduct(TOOL.createPages, {
          parent: { database_id: BUGS },
          pages: [{ properties: { Name: 'Login loops on Safari' } }],
        }),
        inProduct(TOOL.createPages, {
          parent: { database_id: BUGS },
          pages: [{ properties: { Name: 'Export drops the last row' } }],
        }),
        inProduct(TOOL.createPages, {
          parent: { database_id: BUGS },
          pages: [{ properties: { Name: 'Typo on the pricing page' } }],
        }),
      ],
    },
    {
      id: 'jot-an-idea',
      title: 'Put an idea in the private pages, or copy a template page to start a doc',
      runsPerBusyDay: 4,
      calls: [
        {
          tool: TOOL.createPages,
          args: { space: PRIVATE_REF, pages: [{ properties: { title: 'Idea: usage alerts' } }] },
        },
        inProduct(TOOL.duplicatePage, { page_id: SPEC }),
      ],
    },
    {
      id: 'set-up-a-tracker',
      title: 'Create a tracker under a page and shape its columns',
      runsPerBusyDay: 1,
      calls: [
        inProduct(TOOL.createDatabase, { parent: { page_id: ROADMAP }, title: 'Launch checklist' }),
        inProduct(TOOL.updateDataSource, {
          database: BUGS,
          data_source_id: BUGS_SOURCE,
          statements: 'ADD COLUMN "Owner" PEOPLE',
        }),
        inProduct(TOOL.updateDataSource, {
          database: BUGS,
          data_source_id: BUGS_SOURCE,
          statements: 'ADD COLUMN "Due" DATE',
        }),
      ],
    },
    {
      id: 'tidy-up',
      title: 'Move a finished page to the archive and trash a stale draft',
      runsPerBusyDay: 3,
      calls: [
        inProduct(TOOL.movePages, {
          page_or_database_ids: [SPEC],
          new_parent: { page_id: ARCHIVE },
          to_space: OPERATIONS,
        }),
        inProduct(TOOL.deletePages, { page_ids: [DRAFT], user_confirmed: true }),
      ],
    },
    {
      id: 'undo-a-trash',
      title: 'Bring back a page trashed by mistake',
      runsPerBusyDay: 1,
      calls: [inProduct(TOOL.restorePages, { page_ids: [DRAFT] })],
    },
  ],
});

export default notionDemo;
