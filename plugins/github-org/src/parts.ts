/**
 * How the `github-org` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7, §7.2bis.
 * Handbook : docs/handbook/services/github-org.md.
 *
 * Pure. The call is read once by `readOrgCall` (`call.ts`), the reader `execute` sends from.
 * A listing names no item: one part on the organization. Every other call names its secret
 * or variable, one part on it by its ref (`secrets:DEPLOY_KEY`) with its name as the field
 * `name`, known to discovery or not: a name made since is placed by the rules on its name.
 *
 *   list_secrets                                   github-org.list-secrets (organization)
 *   list_variables                                 github-org.list-variables (organization)
 *   list_secret_repositories                       github-org.read-secret
 *   get_variable, list_variable_repositories       github-org.read
 *   set_secret / set_variable                      github-org.secret-write / variable-write
 *     with a visibility                            + secret-reach (selected),
 *                                                    secret-reach-wide (all, private),
 *                                                    variable-reach
 *   set_secret_repositories                        github-org.secret-reach
 *   set_variable_repositories                      github-org.variable-reach
 *   delete_secret / delete_variable                github-org.secret-delete / variable-delete
 */

import {
  ACCOUNT_ROOT_REF,
  qualifiedRef,
  ROOT_UNKNOWN,
  rootResourceOf,
  type Part,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { isDenied, orgLogin, readOrgCall, type Kind, type OrgCall } from './call.ts';
import { ORGANIZATION_TYPE, SECRET_TYPE, SERVICE_ID, TOOL, VARIABLE_TYPE } from './identity.ts';
import { STORE } from './paths.ts';
import { githubOrgResourceTypes } from './resource-types.ts';

export { ORGANIZATION_TYPE, SECRET_TYPE, VARIABLE_TYPE } from './identity.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  listSecrets: a('list-secrets'),
  listVariables: a('list-variables'),
  readSecret: a('read-secret'),
  readVariable: a('read'),
  secretWrite: a('secret-write'),
  secretDelete: a('secret-delete'),
  variableWrite: a('variable-write'),
  variableDelete: a('variable-delete'),
  secretReach: a('secret-reach'),
  secretReachWide: a('secret-reach-wide'),
  variableReach: a('variable-reach'),
} as const;

/** The ref of a secret or a variable: its store and its name. */
export function itemRefOf(of: Kind, name: string): string {
  return qualifiedRef(of === 'secret' ? STORE.secrets : STORE.variables, name);
}

/**
 * The account's organization: the root resource discovery lists (`rootResourceOf`), its ref
 * the login, never the form. The gateway's constant root `ACCOUNT_ROOT_REF` is no login (an
 * organization has one, so discovery always lists it): such a root is unknown. `null` then.
 */
function organizationOf(resources: readonly Resource[]): string | null {
  const root = rootResourceOf(resources, githubOrgResourceTypes);
  if (root === undefined || root.ref === ACCOUNT_ROOT_REF) return null;
  return orgLogin(root.ref);
}

export function partsOfGithubOrg(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const org = organizationOf(resources);
  if (org === null) return { declined: ROOT_UNKNOWN };
  const call = readOrgCall(tool, args, org);
  if (isDenied(call)) return { declined: call.denied };
  if (call.kind === 'list') {
    const action = call.of === 'secret' ? ACTION.listSecrets : ACTION.listVariables;
    return { parts: [{ type: ORGANIZATION_TYPE, resource: org, action }] };
  }
  return { parts: itemParts(call) };
}

function itemParts(call: Exclude<OrgCall, { kind: 'list' }>): Part[] {
  const secret = call.of === 'secret';
  const on = (action: string): Part => ({
    type: secret ? SECRET_TYPE : VARIABLE_TYPE,
    resource: itemRefOf(call.of, call.name),
    action,
    fields: { name: call.name },
  });
  switch (call.kind) {
    case 'list-repositories':
      return [on(secret ? ACTION.readSecret : ACTION.readVariable)];
    case 'get-variable':
      return [on(ACTION.readVariable)];
    case 'set': {
      const write = on(secret ? ACTION.secretWrite : ACTION.variableWrite);
      if (call.reach === undefined) return [write];
      if (!secret) return [write, on(ACTION.variableReach)];
      const wide = call.reach.visibility !== 'selected';
      return [write, on(wide ? ACTION.secretReachWide : ACTION.secretReach)];
    }
    case 'set-repositories':
      return [on(secret ? ACTION.secretReach : ACTION.variableReach)];
    case 'delete':
      return [on(secret ? ACTION.secretDelete : ACTION.variableDelete)];
  }
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const githubOrgToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listSecrets]: [ACTION.listSecrets],
  [TOOL.listVariables]: [ACTION.listVariables],
  [TOOL.listSecretRepositories]: [ACTION.readSecret],
  [TOOL.getVariable]: [ACTION.readVariable],
  [TOOL.listVariableRepositories]: [ACTION.readVariable],
  [TOOL.setSecret]: [ACTION.secretWrite, ACTION.secretReach, ACTION.secretReachWide],
  [TOOL.setVariable]: [ACTION.variableWrite, ACTION.variableReach],
  [TOOL.setSecretRepositories]: [ACTION.secretReach],
  [TOOL.setVariableRepositories]: [ACTION.variableReach],
  [TOOL.deleteSecret]: [ACTION.secretDelete],
  [TOOL.deleteVariable]: [ACTION.variableDelete],
};
