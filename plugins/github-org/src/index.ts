/**
 * `@vaubaan/plugin-github-org` — one GitHub organization's Actions secrets and
 * variables, and which repositories read them.
 *
 * ADR : docs/decisions/github-projects-is-its-own-plugin.md (amendment 2026-12-08).
 * Spec : docs/spec/gateway-risk-model.md §7.2bis.
 * Handbook : docs/handbook/services/github-org.md.
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadActionsYaml,
  loadCatalogFile,
} from '@vaubaan/plugin-sdk';

import { classifyGithubOrg } from './classify.ts';
import { githubOrgCredential } from './credential.ts';
import { githubOrgDataModel } from './data-model.ts';
import { discoverGithubOrgResources, executeGithubOrg } from './execute.ts';
import { githubOrgExamples } from './examples.ts';
import { GITHUB_ORG_ICON, GITHUB_ORG_ICON_COLOR } from './icon.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { githubOrgToolActions, partsOfGithubOrg } from './parts.ts';
import { githubOrgPaths } from './paths.ts';
import { githubOrgResourceTypes } from './resource-types.ts';
import { githubOrgToolTitles, githubOrgTools } from './tools.ts';

export const githubOrgCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

// SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts).
export const githubOrgActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  githubOrgResourceTypes,
);

export const githubOrgPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'GitHub Organization',
  icon: GITHUB_ORG_ICON,
  iconColor: GITHUB_ORG_ICON_COLOR,
  version: '2.0.0',
  description:
    "A GitHub organization's Actions secrets and variables, and which repositories read them.",
  summary:
    "One account is one GitHub organization, opened with a fine-grained personal access token. Each Actions secret and each variable is a resource, held by a mission by name or by label; it reads the secrets' names (never a value) and the variables, sets and deletes them, and chooses which repositories read each. Repository secrets stay with the GitHub plugin.",
  manualRevocation:
    'Delete the token on GitHub: Settings, Developer settings, Personal access tokens, Fine-grained tokens. An owner can also revoke it from the organization settings, under Personal access tokens.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/github-org.md',
  tools: githubOrgTools,
  toolTitles: githubOrgToolTitles,
  secretArguments: { [TOOL.setSecret]: ['value'] },
  resourceRevealingTools: [TOOL.listSecrets, TOOL.listVariables],
  examples: githubOrgExamples,
  dataModel: githubOrgDataModel,
  paths: githubOrgPaths,
  catalog: githubOrgCatalog.catalog,
  credential: githubOrgCredential,
  classify: classifyGithubOrg,
  resourceTypes: githubOrgResourceTypes,
  actions: githubOrgActions,
  toolActions: githubOrgToolActions,
  parts: partsOfGithubOrg,
  execute: executeGithubOrg,
  discoverResources: discoverGithubOrgResources,
});

export default githubOrgPlugin;

export { classifyGithubOrg, githubOrgDataModel, githubOrgPaths, githubOrgTools };
export * from './call.ts';
export {
  ACTION,
  githubOrgToolActions,
  itemRefOf,
  ORGANIZATION_TYPE,
  partsOfGithubOrg,
  SECRET_TYPE,
  VARIABLE_TYPE,
} from './parts.ts';
export { githubOrgResourceTypes, VISIBILITY_FIELD } from './resource-types.ts';
export * from './credential.ts';
export { GITHUB_API_BASE } from './api.ts';
export { discoverGithubOrgResources, executeGithubOrg } from './execute.ts';
export { SERVICE_ID, TOOL } from './identity.ts';
export { STORE } from './paths.ts';
export {
  EXAMPLE_ORGANIZATION,
  EXAMPLE_SECRET,
  EXAMPLE_VARIABLE,
  githubOrgExamples,
} from './examples.ts';
export { sealForGithub } from './seal.ts';
