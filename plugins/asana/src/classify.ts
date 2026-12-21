/**
 * Classifier of the `asana` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §7 ; docs/spec/vaubaan-gateway.md §10.
 * Handbook : docs/handbook/services/asana.md.
 *
 * Pure : no IO, no credential, no clock. `readCall` (call.ts) reads the
 * arguments, `slicesOf` names what the call touches. Every slice but the project list's
 * names `project[<P>]`, the project the caller claims, checked against the
 * mission's resources. A task gid says nothing about its project : the claim
 * is proven by the executor (`membership.ts`) before anything is sent.
 */

import { parseSlice, type ClassifyOutcome, type Resource, type Slice } from '@vaubaan/plugin-sdk';

import { readCall, type AsanaCall } from './call.ts';
import { SERVICE_ID } from './identity.ts';

const s = (path: string): Slice => parseSlice(`${SERVICE_ID}.${path}`);

/** Every slice the call touches. */
export function slicesOf(call: AsanaCall): Slice[] {
  // The mission's project list, answered from its own projects : a root leaf naming no
  // project, so the root decides it (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root).
  if (call.op === 'listProjects') return [s('projects-list.R')];
  const P = `project[${call.project}]`;
  switch (call.op) {
    case 'getProject':
      return [s(`${P}.R`)];
    case 'listSections':
      return [s(`${P}.section[*].R`)];
    case 'listTasks':
    case 'searchTasks':
      return [s(`${P}.task[*].R`)];
    case 'getTask':
      return [s(`${P}.task[${call.task}].R`)];
    case 'listComments':
      return [s(`${P}.task[${call.task}].comment[*].R`)];
    case 'createTask':
      return [s(`${P}.task.W`)];
    case 'updateTask':
      // Layered : overwriting the name or the description is also a rewrite.
      return call.changes.name !== undefined || call.changes.notes !== undefined
        ? [s(`${P}.task[${call.task}].W`), s(`${P}.task[${call.task}].rewrite.W`)]
        : [s(`${P}.task[${call.task}].W`)];
    case 'addComment':
      return [s(`${P}.task[${call.task}].comment.W`)];
    case 'deleteTask':
      // Layered : a deletion is a change of the task AND a deletion.
      return [s(`${P}.task[${call.task}].W`), s(`${P}.task[${call.task}].delete.W`)];
  }
}

export function classifyAsana(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const call = readCall(tool, args, resources);
  if ('denied' in call) return { denied: call.denied };
  return { slices: slicesOf(call) };
}
