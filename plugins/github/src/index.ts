/**
 * `@vaubaan/plugin-github` — the GitHub plugin.
 *
 * Spec : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADR  : docs/decisions/plugin-contract-and-credential-spec.md.
 * Handbook : docs/handbook/services/github.md ; guide : plugins/README.md.
 *
 * The plugin imports `@vaubaan/plugin-sdk` only. `definePlugin` validates
 * the definition at import time ; the YAML catalog is loaded here, once,
 * when the module is first imported (that is, at gateway boot).
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadActionsYaml,
  loadCatalogFile,
} from '@vaubaan/plugin-sdk';

import { classifyGithub } from './classify.ts';
import { createdGithubResources } from './created.ts';
import { githubCredential } from './credential.ts';
import { githubDataModel } from './data-model.ts';
import { githubToolActions, partsOfGithub } from './parts.ts';
import { githubPaths } from './paths.ts';
import { githubResourceTypes } from './resource-types.ts';
import { discoverGithubResources, executeGithub } from './execute.ts';
import { githubGitRemoteOf } from './git-remote.ts';
import { githubExamples } from './examples.ts';
import { githubMissionCard } from './mission-card.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { GITHUB_ICON, GITHUB_ICON_COLOR } from './icon.ts';
import { githubToolTitles } from './tool-titles.ts';
import { githubTools } from './tools.ts';

// The YAML sits next to this module ; `catalogPathNextTo` keeps the path a
// filesystem path the bundler leaves alone (docs/handbook/plugin-sdk.md).
export const GITHUB_CATALOG_PATH = catalogPathNextTo(import.meta.url);

export const githubCatalog = loadCatalogFile(GITHUB_CATALOG_PATH);

/** The git remote ; its working-branch words are read from the catalog, the one list. */
export const githubGitRemote = githubGitRemoteOf(githubCatalog.catalog);

// SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts).
export const githubActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  githubResourceTypes,
);

export const githubPlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'GitHub',
  icon: GITHUB_ICON,
  iconColor: GITHUB_ICON_COLOR,
  version: '8.0.0',
  description:
    'Repositories, branches, files, pull requests, issues, releases and workflows a fine-grained token reaches.',
  summary:
    'One account is one repository and a fine-grained personal access token made at GitHub for it alone; another repository is another account. Its resources are the branches of the repository, which a mission picks by name or by a label held now and later (dev = feat/*, fix/*); issues, pull requests, workflows and releases belong to the repository, open to a mission holding one of its branches. Protected and working branches are told apart by two permissions. Running CI is a verb of its own, on a held branch.',
  manualRevocation:
    'Delete the token at GitHub, signed in as the account that created it: Settings, Developer settings, Personal access tokens, Fine-grained tokens.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/github.md',
  // The instance as the agents' git remote (spec §4.1 ter) : clone, fetch and push
  // with the mission key as the password, every push decided ref by ref.
  gitRemote: githubGitRemote,
  tools: githubTools,
  toolTitles: githubToolTitles,
  examples: githubExamples,
  dataModel: githubDataModel,
  paths: githubPaths,
  catalog: githubCatalog.catalog,
  credential: githubCredential,
  classify: classifyGithub,
  resourceTypes: githubResourceTypes,
  actions: githubActions,
  toolActions: githubToolActions,
  parts: partsOfGithub,
  // A new branch is recorded on the account at once, where its rules place it.
  creatingTools: [TOOL.createBranch],
  createdResources: createdGithubResources,
  // A secret's value is shown to no person : the approval view prints its fingerprint.
  secretArguments: { [TOOL.setSecret]: ['value'] },
  execute: executeGithub,
  discoverResources: discoverGithubResources,
  // The git remote of each repository on the mission's card, beside the rights it shows.
  missionCard: githubMissionCard,
});

export default githubPlugin;

export { classifyGithub, githubCredential, githubDataModel, githubPaths, githubTools };
export { ACTION, githubToolActions, gitPartsOf, partsOfCall, partsOfGithub } from './parts.ts';
export {
  BRANCH_TYPE,
  githubResourceTypes,
  PROTECTION_FIELD,
  REPOSITORY_TYPE,
} from './resource-types.ts';
export {
  expiryOf,
  GITHUB_REPOSITORY_FIELD,
  GITHUB_TOKEN_FIELD,
  verifyGithubToken,
} from './credential.ts';
export { GITHUB_TOKEN_PERMISSIONS } from './permissions.ts';
export { SERVICE_ID, TOOL, TOOL_PREFIX } from './identity.ts';
export { EXAMPLE_BRANCHES, githubExamples } from './examples.ts';
export { createdGithubResources } from './created.ts';
export { discoverGithubResources, executeGithub } from './execute.ts';
export { GIT_FETCH_TOOL, GIT_PUSH_TOOL, readGitCall } from './git-call.ts';
export { COMPARE_MAX_COMMITS, COMPARE_MAX_FILES, workingBranchesOf } from './git-remote.ts';
