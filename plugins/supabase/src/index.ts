/**
 * `@vaubaan/plugin-supabase` — the Supabase plugin.
 *
 * Spec : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADR  : docs/decisions/plugin-contract-and-credential-spec.md.
 * Handbook : docs/handbook/services/supabase.md ; guide : plugins/README.md.
 *
 * The plugin imports `@vaubaan/plugin-sdk` only. `definePlugin` validates the
 * definition at import time and the YAML catalog is loaded here, once, when
 * the module is first imported (that is, at gateway boot).
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadCatalogFile,
  loadActionsYaml,
} from '@vaubaan/plugin-sdk';

import { classifySupabase, SUPABASE_CLASSIFIED_TOOLS, SUPABASE_TOOL_PLANES } from './classify.ts';
import { supabaseCredential } from './credential.ts';
import { supabaseDataModel } from './data-model.ts';
import { supabasePaths } from './paths.ts';
import { discoverSupabaseResources, executeSupabase } from './execute.ts';
import { SUPABASE_ICON, SUPABASE_ICON_COLOR } from './icon.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { supabaseToolTitles } from './tool-titles.ts';
import { supabaseTools } from './tools.ts';
import { supabaseExamples } from './examples.ts';
import { partsOfSupabase, supabaseToolActions } from './parts.ts';
import { supabaseResourceTypes } from './resource-types.ts';

// The YAML sits next to this module ; `catalogPathNextTo` keeps the path a
// filesystem path the bundler leaves alone (docs/handbook/plugin-sdk.md).
export const supabaseCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

// SDK 6: the actions sit next to this module too (`src/actions.yaml`).
export const supabaseActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  supabaseResourceTypes,
);

export const supabasePlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Supabase',
  icon: SUPABASE_ICON,
  iconColor: SUPABASE_ICON_COLOR,
  version: '8.1.0',
  description:
    'Postgres, storage, auth and edge functions of Supabase projects, through the Management API.',
  summary:
    'One account is one personal access token of the Management API, scoped to the whole organization; one resource is one project (database, storage, auth and edge functions). A project can hold preview branches: each one, opened for a pull request, is a resource of its own carrying the label preview Supabase gives it. Any other word (staging, prod, …) is a label of yours, given to projects by name or by hand.',
  manualRevocation:
    'Delete the token in Supabase, signed in as the account that created it: Account preferences, Access tokens.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/supabase.md',
  tools: supabaseTools,
  toolTitles: supabaseToolTitles,
  examples: supabaseExamples,
  dataModel: supabaseDataModel,
  paths: supabasePaths,
  catalog: supabaseCatalog.catalog,
  credential: supabaseCredential,
  classify: classifySupabase,
  resourceTypes: supabaseResourceTypes,
  actions: supabaseActions,
  toolActions: supabaseToolActions,
  parts: partsOfSupabase,
  execute: executeSupabase,
  discoverResources: discoverSupabaseResources,
  // A listing of preview branches reveals the branches opened since the last
  // discovery (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
  resourceRevealingTools: [TOOL.listBranches],
});

export default supabasePlugin;

export {
  classifySupabase,
  supabaseCredential,
  supabaseDataModel,
  supabasePaths,
  supabaseTools,
  SUPABASE_CLASSIFIED_TOOLS,
  SUPABASE_TOOL_PLANES,
};
export type { SupabasePlane } from './classify.ts';
export { MAX_DISCOVERED_PROJECTS } from './execute.ts';
export { SERVICE_ID, SUPABASE_API_BASE, TOOL, projectUrl } from './identity.ts';
export {
  AUTH_CONFIG_PUBLIC_FIELDS,
  FUNCTION_SECRET_PUBLIC_FIELDS,
  BRANCH_CONFIG_PUBLIC_FIELDS,
  REDACTED_VALUE,
  redactAuthConfig,
  redactBranchConfig,
  redactFunctionSecrets,
} from './redact.ts';
export { supabaseBearerOf, verifySupabaseToken, SUPABASE_TOKEN_FIELD } from './credential.ts';
export {
  EXAMPLE_ACCOUNT,
  EXAMPLE_PREVIEW_BRANCH,
  EXAMPLE_STAGING_PROJECT,
  supabaseExamples,
} from './examples.ts';
export * from './parts.ts';
export { supabaseResourceTypes } from './resource-types.ts';
