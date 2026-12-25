/**
 * How the `railway` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/railway.md.
 *
 * Pure. A call is first read by the reader `execute` sends from (`call.ts`), its refusals in
 * this order, each declined with the sentence `execute` refuses with: an unknown tool
 * (`TOOL_KIND`), an undeclared or unbound argument (`undeclaredArgument`), then for a project
 * tool the target (`resolveTarget`), the variables written (`readVariableWrite`), a project
 * with no environment listed, and for `list-services` an environment of the project that is
 * not a Railway id. Then:
 *
 * - the account tools (who is signed in, the project list, project creation) are one part on
 *   the account, the root; a creation names the project it makes;
 * - every project call lands in the environment its `environmentId` names, the project's child
 *   (risk model §2.3: production and staging do not carry the same stakes). `list-services`,
 *   whose upstream takes no environment, reads every environment of the project, one part
 *   each, and so does Railway's agent when the call names none;
 * - a read of the logs or the variables also carries `read-runtime`: a label never reads them
 *   without the runtime read;
 * - a replacement of every variable adds `bulk-variables-replace`; the agent carries its session
 *   on the account and, in each environment it may reach, a deploy, a variable write and a
 *   replacement of every variable.
 */

import {
  declinedOf,
  type Part,
  type PartsAccount,
  type PartsOutcome,
  qualifiedRef,
  type Resource,
  ROOT_UNKNOWN,
  rootResourceOf,
} from '@vaubaan/plugin-sdk';

import {
  environmentsOf,
  railwayId,
  readVariableWrite,
  resolveTarget,
  TOOL_KIND,
  undeclaredArgument,
  unknownGiven,
} from './call.ts';
import { projectsOf, withProjectsReached } from './environments.ts';
import { ACCOUNT_TYPE, ENVIRONMENT_TYPE, PROJECT_TYPE, SERVICE_ID, TOOL } from './identity.ts';
import { railwayResourceTypes } from './resource-types.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readAccount: a('read-account'),
  readRuntime: a('read-runtime'),
  readLogs: a('read-logs'),
  readVariables: a('read-variables'),
  deploy: a('deploy'),
  upsertVariable: a('upsert-variable'),
  bulkVariablesReplace: a('bulk-variables-replace'),
  createProject: a('create-project'),
  agentAction: a('agent-action'),
} as const;

/** The actions of a project tool, each a part on every environment the call reaches. */
const ENVIRONMENT_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listServices]: [ACTION.readRuntime],
  [TOOL.listDeployments]: [ACTION.readRuntime],
  [TOOL.getStatus]: [ACTION.readRuntime],
  [TOOL.getLogs]: [ACTION.readLogs, ACTION.readRuntime],
  [TOOL.listVariables]: [ACTION.readVariables, ACTION.readRuntime],
  [TOOL.redeploy]: [ACTION.deploy],
  [TOOL.acceptDeploy]: [ACTION.deploy],
  [TOOL.upsertVariable]: [ACTION.upsertVariable],
  [TOOL.deleteVariable]: [ACTION.upsertVariable],
  [TOOL.upsertVariables]: [ACTION.upsertVariable],
  [TOOL.railwayAgent]: [ACTION.deploy, ACTION.upsertVariable, ACTION.bulkVariablesReplace],
};

/** `ServicePlugin.parts` of the `railway` plugin. */
export function partsOfRailway(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
): PartsOutcome {
  if (!Object.hasOwn(TOOL_KIND, tool)) return { declined: `unknown railway tool '${tool}'.` };
  // The rewrapped tools forward their arguments whole: one the schema does not declare is
  // refused here rather than left to the upstream schema to reject.
  const undeclared = undeclaredArgument(tool, args);
  if (undeclared !== null) return { declined: undeclared };
  const projects = projectsOf(resources);

  if (tool === TOOL.whoami || tool === TOOL.listProjects || tool === TOOL.createProject) {
    const root = rootResourceOf(resources, railwayResourceTypes);
    if (root === undefined) return { declined: ROOT_UNKNOWN };
    const on = (action: string): Part => ({ type: ACCOUNT_TYPE, resource: root.ref, action });
    if (tool !== TOOL.createProject) return { parts: [on(ACTION.readAccount)] };
    return {
      parts: [on(ACTION.createProject)],
      ...(typeof args.name === 'string' && args.name !== ''
        ? { creates: { type: PROJECT_TYPE, parent: root.ref, name: args.name } }
        : {}),
    };
  }

  const actions = ENVIRONMENT_ACTIONS[tool];
  if (actions === undefined) return { declined: `unknown railway tool '${tool}'.` };
  // A refusal of the target carries its unknown value with it.
  const target = resolveTarget(tool, args, projects, withProjectsReached(resources, account));
  if ('denied' in target) return declinedOf(target);
  const write = readVariableWrite(tool, args);
  if (write !== null && 'denied' in write) return declinedOf(write);
  const project = target.project.ref;
  // The environment the call names, else every environment of the project.
  const environments =
    target.environmentId !== null
      ? [target.environmentId]
      : environmentsOf(target.project).map((env) => env.id);
  // None listed: no fact of discovery on a project the mission may not reach (P852).
  if (environments.length === 0) return declinedOf(unknownGiven(args));
  // `list-services` reads every environment of the project: each must be a Railway id.
  if (tool === TOOL.listServices && environments.some((env) => railwayId(env) === null)) {
    return { declined: `${TOOL.listServices}: an environment of the project is not a Railway id.` };
  }

  const replacesAll = write !== null && write.replacesAll;
  const reached =
    tool === TOOL.upsertVariables && replacesAll
      ? [...actions, ACTION.bulkVariablesReplace]
      : actions;
  const parts: Part[] = environments.flatMap((env) =>
    reached.map((action) => ({
      type: ENVIRONMENT_TYPE,
      resource: qualifiedRef(project, env),
      action,
    })),
  );
  if (tool === TOOL.railwayAgent) {
    const root = rootResourceOf(resources, railwayResourceTypes);
    if (root === undefined) return { declined: ROOT_UNKNOWN };
    parts.unshift({ type: ACCOUNT_TYPE, resource: root.ref, action: ACTION.agentAction });
  }
  return { parts };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const railwayToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.whoami]: [ACTION.readAccount],
  [TOOL.listProjects]: [ACTION.readAccount],
  [TOOL.createProject]: [ACTION.createProject],
  ...ENVIRONMENT_ACTIONS,
  [TOOL.upsertVariables]: [ACTION.upsertVariable, ACTION.bulkVariablesReplace],
  [TOOL.railwayAgent]: [
    ACTION.agentAction,
    ACTION.deploy,
    ACTION.upsertVariable,
    ACTION.bulkVariablesReplace,
  ],
};
