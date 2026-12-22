/**
 * How the `github-projects` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/github-projects.md.
 *
 * Pure. The call is read once by `readProjectCall` (`call.ts`), the reader `execute` sends
 * from: the project, every id and every argument are checked there, and a call it cannot
 * read is declined. `add_project_item` adds a draft only: a call naming an existing issue or
 * pull request is declined there (P924), its repository a type this plugin does not have. Each
 * call is one part on its project, the root:
 *
 *   get_project, list_project_fields, get_project_field,
 *   list_project_items, get_project_item, list_project_view_items   github-projects.read
 *   add_project_item, add_project_draft                             github-projects.item-add
 *   update_project_item                                             github-projects.item-write
 *   delete_project_item                                             github-projects.item-delete
 *   create_project_field, create_project_view                       github-projects.board-shape
 */

import { declinedOf, type PartsOutcome, type Resource } from '@vaubaan/plugin-sdk';

import { isDenied, readProjectCall, type ProjectCall } from './call.ts';
import { PROJECT_TYPE, SERVICE_ID, TOOL } from './identity.ts';

export { PROJECT_TYPE };

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  read: a('read'),
  itemAdd: a('item-add'),
  itemWrite: a('item-write'),
  itemDelete: a('item-delete'),
  boardShape: a('board-shape'),
} as const;

const ACTION_OF_KIND: Readonly<Record<ProjectCall['kind'], string>> = {
  'get-project': ACTION.read,
  'list-fields': ACTION.read,
  'get-field': ACTION.read,
  'list-items': ACTION.read,
  'get-item': ACTION.read,
  'list-view-items': ACTION.read,
  'add-draft': ACTION.itemAdd,
  'update-item': ACTION.itemWrite,
  'delete-item': ACTION.itemDelete,
  'create-field': ACTION.boardShape,
  'create-view': ACTION.boardShape,
};

export function partsOfGithubProjects(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const call = readProjectCall(tool, args, resources);
  if (isDenied(call)) return declinedOf(call);
  return {
    parts: [{ type: PROJECT_TYPE, resource: call.project.ref, action: ACTION_OF_KIND[call.kind] }],
  };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const githubProjectsToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.getProject]: [ACTION.read],
  [TOOL.listProjectFields]: [ACTION.read],
  [TOOL.getProjectField]: [ACTION.read],
  [TOOL.listProjectItems]: [ACTION.read],
  [TOOL.getProjectItem]: [ACTION.read],
  [TOOL.listProjectViewItems]: [ACTION.read],
  [TOOL.addProjectItem]: [ACTION.itemAdd],
  [TOOL.addProjectDraft]: [ACTION.itemAdd],
  [TOOL.updateProjectItem]: [ACTION.itemWrite],
  [TOOL.deleteProjectItem]: [ACTION.itemDelete],
  [TOOL.createProjectField]: [ACTION.boardShape],
  [TOOL.createProjectView]: [ACTION.boardShape],
};
