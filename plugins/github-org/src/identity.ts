/**
 * Identity of the `github-org` service — the one place its ids are written.
 * Everything else (the plugin id, the action ids, the tool names, the
 * resources discovery returns, the credential fields) is derived from here.
 *
 * ADR : github-projects-is-its-own-plugin (amendment 2026-12-08, an
 *       organization's Actions secrets and variables).
 */

import { toolPrefixFor } from '@vaubaan/plugin-sdk';

/** The service id. Tool prefix : `github_org__`. */
export const SERVICE_ID = 'github-org';

const prefix = toolPrefixFor(SERVICE_ID);

/** The MCP tool names. Declared in `tools.ts`, read in `call.ts`, dispatched in `execute.ts`. */
export const TOOL = {
  listSecrets: `${prefix}list_secrets`,
  listSecretRepositories: `${prefix}list_secret_repositories`,
  setSecret: `${prefix}set_secret`,
  setSecretRepositories: `${prefix}set_secret_repositories`,
  deleteSecret: `${prefix}delete_secret`,
  listVariables: `${prefix}list_variables`,
  getVariable: `${prefix}get_variable`,
  listVariableRepositories: `${prefix}list_variable_repositories`,
  setVariable: `${prefix}set_variable`,
  setVariableRepositories: `${prefix}set_variable_repositories`,
  deleteVariable: `${prefix}delete_variable`,
} as const;

export type GithubOrgTool = (typeof TOOL)[keyof typeof TOOL];

/** The types of the tree: the organization (the root), its secrets and its variables. */
export const ORGANIZATION_TYPE = 'organization';
export const SECRET_TYPE = 'secret';
export const VARIABLE_TYPE = 'variable';

/**
 * The store of each kind, in the item refs: a secret and a variable may share a name, so each
 * is known inside its store, as GitHub's addresses `/orgs/{org}/actions/secrets/{name}` read
 * (`secrets:DEPLOY_KEY`, `variables:REGION`).
 */
export const STORE = { secrets: 'secrets', variables: 'variables' } as const;
