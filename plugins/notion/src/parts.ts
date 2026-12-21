/**
 * How the `notion` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/notion.md.
 *
 * Pure: no IO, no credential. The arguments are read once, by `readNotionCall` (the reader
 * `execute` sends from); each target it finds is one part on its space, the 5.x slice it
 * gave, mapped to the action that slice touched:
 *
 *   list_spaces                       notion.read-spaces       on the workspace
 *   fetch of notion://docs/…          notion.read-docs         on the workspace
 *   search, fetch                     notion.read-content      on the space
 *   query_data_sources                notion.query-databases
 *   get_comments                      notion.read-comments
 *   create_pages, duplicate_page      notion.page-create (a page, a subpage, a copy)
 *   create_pages in a database        notion.entry-create
 *   update_page                       notion.page-update
 *   move_pages                        notion.page-move         on the source and the target space
 *   delete_pages / restore_pages      notion.page-trash / notion.page-restore
 *   create_database                   notion.database-create
 *   update_data_source                notion.database-update
 *   create_comment                    notion.comment-create (a discussion or a reply)
 *   update / delete_comment, resolve  notion.comment-edit
 *
 * Several pages of one call on one space are one part: an action counts calls, not pages.
 */

import {
  declinedOf,
  ROOT_UNKNOWN,
  rootResourceOf,
  type Part,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readNotionCall, type Target } from './call.ts';
import { SERVICE_ID, SPACE_TYPE, TOOL, WORKSPACE_TYPE } from './identity.ts';
import { notionResourceTypes } from './resource-types.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readSpaces: a('read-spaces'),
  readDocs: a('read-docs'),
  readContent: a('read-content'),
  queryDatabases: a('query-databases'),
  readComments: a('read-comments'),
  pageCreate: a('page-create'),
  pageUpdate: a('page-update'),
  pageMove: a('page-move'),
  pageTrash: a('page-trash'),
  pageRestore: a('page-restore'),
  databaseCreate: a('database-create'),
  databaseUpdate: a('database-update'),
  entryCreate: a('entry-create'),
  commentCreate: a('comment-create'),
  commentEdit: a('comment-edit'),
} as const;

const PAGE_LEAF = {
  subpage: ACTION.pageCreate,
  duplicate: ACTION.pageCreate,
  move: ACTION.pageMove,
  trash: ACTION.pageTrash,
  restore: ACTION.pageRestore,
} as const;

/** The action of a target on its space (every target but the documentation has one). */
function actionOf(target: Exclude<Target, { kind: 'docs' }>): string {
  switch (target.kind) {
    case 'space':
      return ACTION.readContent;
    case 'new-page':
      return ACTION.pageCreate;
    case 'new-database':
      return ACTION.databaseCreate;
    case 'page':
      if (target.leaf !== undefined) return PAGE_LEAF[target.leaf];
      return target.action === 'R' ? ACTION.readContent : ACTION.pageUpdate;
    case 'database':
      return target.action === 'R' ? ACTION.readContent : ACTION.databaseUpdate;
    case 'entry':
      return target.action === 'R' ? ACTION.queryDatabases : ACTION.entryCreate;
    case 'comment':
      if (target.action === 'R') return ACTION.readComments;
      return target.comment === null || target.reply === true
        ? ACTION.commentCreate
        : ACTION.commentEdit;
  }
}

export function partsOfNotion(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const read = readNotionCall(tool, args, resources);
  if ('denied' in read) return declinedOf(read);
  const { call } = read;
  const onRoot = (action: string): PartsOutcome => {
    const root = rootResourceOf(resources, notionResourceTypes);
    if (!root) return { declined: ROOT_UNKNOWN };
    return { parts: [{ type: WORKSPACE_TYPE, resource: root.ref, action }] };
  };
  if (call.kind === 'list-spaces') return onRoot(ACTION.readSpaces);
  if (call.targets.some((target) => target.kind === 'docs')) return onRoot(ACTION.readDocs);
  const parts: Part[] = [];
  for (const target of call.targets) {
    if (target.kind === 'docs') continue;
    const part = { type: SPACE_TYPE, resource: target.space, action: actionOf(target) };
    if (!parts.some((p) => p.resource === part.resource && p.action === part.action)) {
      parts.push(part);
    }
  }
  return { parts };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const notionToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listSpaces]: [ACTION.readSpaces],
  [TOOL.search]: [ACTION.readContent],
  [TOOL.fetch]: [ACTION.readContent, ACTION.readDocs],
  [TOOL.queryDataSources]: [ACTION.queryDatabases],
  [TOOL.createPages]: [ACTION.pageCreate, ACTION.entryCreate],
  [TOOL.updatePage]: [ACTION.pageUpdate],
  [TOOL.duplicatePage]: [ACTION.pageCreate],
  [TOOL.movePages]: [ACTION.pageMove],
  [TOOL.deletePages]: [ACTION.pageTrash],
  [TOOL.restorePages]: [ACTION.pageRestore],
  [TOOL.createDatabase]: [ACTION.databaseCreate],
  [TOOL.updateDataSource]: [ACTION.databaseUpdate],
  [TOOL.getComments]: [ACTION.readComments],
  [TOOL.createComment]: [ACTION.commentCreate],
  [TOOL.updateComment]: [ACTION.commentEdit],
  [TOOL.deleteComment]: [ACTION.commentEdit],
  [TOOL.setDiscussionResolved]: [ACTION.commentEdit],
};
