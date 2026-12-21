/**
 * How the `asana` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/asana.md.
 *
 * Pure: no IO, no credential. The arguments are read once, by `readCall` (the reader
 * `execute` sends from). Every call but the project list is on the project it names, never one
 * deduced when the call names none; a task gid says nothing of its project, so the executor proves
 * the claim (`membership.ts`) before anything is sent.
 *
 *   list_projects                              asana.read-projects-list   on the account
 *   get_project, list_sections                 asana.project-read         on the project
 *   list_tasks, search_tasks, get_task         asana.task-read
 *   list_comments                              asana.comment-read
 *   create_task                                asana.task-create
 *   update_task                                asana.task-update (+ asana.task-rewrite when
 *                                              it overwrites the name or the description)
 *   add_comment                                asana.comment-create
 *   delete_task                                asana.task-update + asana.task-delete
 *
 * The two layered splits are the 5.x ones, kept on purpose: a label that held a deletion
 * without the change of a task could not delete under 5.x; splitting a deletion into one
 * action alone would widen it through the port.
 */

import {
  ROOT_UNKNOWN,
  declinedOf,
  rootResourceOf,
  type Part,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readCall, type AsanaCall } from './call.ts';
import { ACCOUNT_TYPE, PROJECT_TYPE, SERVICE_ID, TOOL } from './identity.ts';
import { asanaResourceTypes } from './resource-types.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readProjectsList: a('read-projects-list'),
  projectRead: a('project-read'),
  taskRead: a('task-read'),
  commentRead: a('comment-read'),
  taskCreate: a('task-create'),
  taskUpdate: a('task-update'),
  taskRewrite: a('task-rewrite'),
  commentCreate: a('comment-create'),
  taskDelete: a('task-delete'),
} as const;

/** The actions of a call on its project, in order. */
function projectActions(call: Exclude<AsanaCall, { op: 'listProjects' }>): string[] {
  switch (call.op) {
    case 'getProject':
    case 'listSections':
      return [ACTION.projectRead];
    case 'listTasks':
    case 'searchTasks':
    case 'getTask':
      return [ACTION.taskRead];
    case 'listComments':
      return [ACTION.commentRead];
    case 'createTask':
      return [ACTION.taskCreate];
    case 'updateTask':
      return call.changes.name !== undefined || call.changes.notes !== undefined
        ? [ACTION.taskUpdate, ACTION.taskRewrite]
        : [ACTION.taskUpdate];
    case 'addComment':
      return [ACTION.commentCreate];
    case 'deleteTask':
      return [ACTION.taskUpdate, ACTION.taskDelete];
  }
}

export function partsOfAsana(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const call = readCall(tool, args, resources);
  if ('denied' in call) return declinedOf(call);
  if (call.op === 'listProjects') {
    const root = rootResourceOf(resources, asanaResourceTypes);
    if (!root) return { declined: ROOT_UNKNOWN };
    return { parts: [{ type: ACCOUNT_TYPE, resource: root.ref, action: ACTION.readProjectsList }] };
  }
  const parts: Part[] = projectActions(call).map((action) => ({
    type: PROJECT_TYPE,
    resource: call.project,
    action,
  }));
  return { parts };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const asanaToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listProjects]: [ACTION.readProjectsList],
  [TOOL.getProject]: [ACTION.projectRead],
  [TOOL.listSections]: [ACTION.projectRead],
  [TOOL.listTasks]: [ACTION.taskRead],
  [TOOL.searchTasks]: [ACTION.taskRead],
  [TOOL.getTask]: [ACTION.taskRead],
  [TOOL.listComments]: [ACTION.commentRead],
  [TOOL.createTask]: [ACTION.taskCreate],
  [TOOL.updateTask]: [ACTION.taskUpdate, ACTION.taskRewrite],
  [TOOL.addComment]: [ACTION.commentCreate],
  [TOOL.deleteTask]: [ACTION.taskUpdate, ACTION.taskDelete],
};
