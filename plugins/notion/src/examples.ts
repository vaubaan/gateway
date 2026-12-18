/**
 * Representative calls of every tool of the `notion` service
 * (`ServicePlugin.examples`) : the samples the plugin's tests run through the
 * kit (catalog coverage, identifier proof, catalog and data-model tests) and
 * the site classifies when it builds (ADR plugin-contract-and-credential-spec,
 * amendment 2026-11-05). One realistic call per tool, and the refused ones.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { PRIVATE_REF, SERVICE_ID, SPACE_TYPE, TOOL, WORKSPACE_TYPE } from './identity.ts';

const id = (digit: string) =>
  `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;

/** A teamspace of the mission, and one outside it. */
export const TEAMSPACE = id('1');
export const OTHER_TEAMSPACE = id('2');
export const PAGE = id('3');
export const OTHER_PAGE = id('4');
export const DB = id('5');
export const DS = id('6');
export const DISCUSSION = id('7');
export const COMMENT = id('8');
export const WORKSPACE = id('9');

/** The workspace, the root discovery lists (SDK 6). */
export const EXAMPLE_WORKSPACE: Resource = {
  service: SERVICE_ID,
  ref: WORKSPACE,
  type: WORKSPACE_TYPE,
  displayName: 'Acme',
};

/** The teamspace the samples run on unless they name others. */
export const EXAMPLE_TEAMSPACE: Resource = {
  service: SERVICE_ID,
  ref: TEAMSPACE,
  type: SPACE_TYPE,
  parent: WORKSPACE,
  displayName: 'Engineering',
  metadata: { kind: 'teamspace', role: 'member' },
};
export const EXAMPLE_PRIVATE: Resource = {
  service: SERVICE_ID,
  ref: PRIVATE_REF,
  type: SPACE_TYPE,
  parent: WORKSPACE,
  displayName: 'Private',
  metadata: { kind: 'private' },
};
const both = [EXAMPLE_WORKSPACE, EXAMPLE_TEAMSPACE, EXAMPLE_PRIVATE];
const source = `collection://${DS}`;

export const notionExamples: ToolSamples = samplesOn([EXAMPLE_WORKSPACE, EXAMPLE_TEAMSPACE], {
  [TOOL.listSpaces]: [{ args: {} }, { args: {}, resources: both }],
  [TOOL.search]: [
    { args: { space: TEAMSPACE, query: 'roadmap' } },
    { args: { space: PRIVATE_REF, query: 'ideas' }, resources: both },
    { args: { space: OTHER_TEAMSPACE, query: 'roadmap' }, expectDenied: true },
    { args: { query: 'roadmap', teamspace_id: OTHER_TEAMSPACE }, expectDenied: true },
  ],
  [TOOL.fetch]: [
    { args: { space: TEAMSPACE, id: `https://app.notion.com/p/${PAGE.replaceAll('-', '')}` } },
    { args: { id: source }, expectDenied: true },
    // Notion's docs : no space needed, even on a mission of several.
    { args: { id: 'notion://docs/enhanced-markdown-spec' }, resources: both },
  ],
  [TOOL.queryDataSources]: [
    {
      args: {
        space: TEAMSPACE,
        database: DB,
        data: { mode: 'rows', data_source_url: source, limit: 20 },
      },
    },
    {
      args: {
        space: TEAMSPACE,
        database: DB,
        data: { mode: 'sql', data_source_urls: [source], query: `SELECT * FROM "${source}"` },
      },
    },
  ],
  [TOOL.createPages]: [
    {
      args: {
        space: TEAMSPACE,
        parent: { page_id: PAGE },
        pages: [{ properties: { title: 'Weekly notes' } }],
      },
    },
    {
      args: {
        space: TEAMSPACE,
        parent: { teamspace_id: TEAMSPACE },
        pages: [{ properties: { title: 'Onboarding' } }],
      },
    },
    {
      args: {
        space: TEAMSPACE,
        parent: { database_id: DB },
        pages: [{ properties: { Name: 'Fix login' } }],
      },
    },
    { args: { space: PRIVATE_REF, pages: [{ properties: { title: 'Ideas' } }] }, resources: both },
    { args: { pages: [{ properties: { title: 'Ideas' } }] }, expectDenied: true },
  ],
  [TOOL.updatePage]: [
    {
      args: {
        space: TEAMSPACE,
        page_id: PAGE,
        command: 'update_properties',
        properties: { title: 'Renamed' },
      },
    },
    { args: { page_id: PAGE, command: 'apply_template' }, expectDenied: true },
  ],
  [TOOL.duplicatePage]: [{ args: { space: TEAMSPACE, page_id: PAGE } }],
  [TOOL.movePages]: [
    {
      args: { space: TEAMSPACE, page_or_database_ids: [PAGE], new_parent: { page_id: OTHER_PAGE } },
    },
    {
      args: {
        space: TEAMSPACE,
        page_or_database_ids: [PAGE],
        new_parent: { type: 'workspace' },
        to_space: PRIVATE_REF,
      },
      resources: both,
    },
    {
      args: {
        page_or_database_ids: [PAGE],
        new_parent: { page_id: OTHER_PAGE },
        to_space: OTHER_TEAMSPACE,
      },
      expectDenied: true,
    },
  ],
  [TOOL.deletePages]: [{ args: { space: TEAMSPACE, page_ids: [PAGE], user_confirmed: true } }],
  [TOOL.restorePages]: [{ args: { space: TEAMSPACE, page_ids: [PAGE] } }],
  [TOOL.createDatabase]: [
    { args: { space: TEAMSPACE, parent: { page_id: PAGE }, title: 'Tasks' } },
  ],
  [TOOL.updateDataSource]: [
    {
      args: {
        space: TEAMSPACE,
        database: DB,
        data_source_id: source,
        statements: 'ADD COLUMN "Owner" PEOPLE',
      },
    },
  ],
  [TOOL.getComments]: [{ args: { space: TEAMSPACE, page_id: PAGE } }],
  [TOOL.createComment]: [
    { args: { space: TEAMSPACE, page_id: PAGE, rich_text: [{ text: { content: 'Looks good' } }] } },
    {
      args: {
        space: TEAMSPACE,
        page_id: PAGE,
        discussion_id: DISCUSSION,
        rich_text: [{ text: { content: '+1' } }],
      },
    },
  ],
  [TOOL.updateComment]: [
    { args: { space: TEAMSPACE, page: PAGE, comment_id: COMMENT, markdown: 'Fixed typo' } },
  ],
  [TOOL.deleteComment]: [{ args: { space: TEAMSPACE, page: PAGE, comment_id: COMMENT } }],
  [TOOL.setDiscussionResolved]: [
    { args: { space: TEAMSPACE, page: PAGE, discussion_id: DISCUSSION, resolved: true } },
  ],
});
