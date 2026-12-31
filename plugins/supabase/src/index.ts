/**
 * `@vaubaan/plugin-supabase` — the Supabase plugin.
 *
 * Spec : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADR  : docs/decisions/plugin-contract-and-credential-spec.md.
 * Handbook : docs/handbook/services/supabase.md ; guide : plugins/README.md.
 *
 * The plugin imports `@vaubaan/plugin-sdk` only. `definePlugin` validates the
 * definition at import time and the YAML actions are loaded here, once, when
 * the module is first imported (that is, at gateway boot).
 */

import { catalogPathNextTo, definePlugin, loadActionsYaml } from '@vaubaan/plugin-sdk';

import { supabaseCredential } from './credential.ts';
import { discoverSupabaseResources, executeSupabase } from './execute.ts';
import { putSupabaseDeploy } from './functions.ts';
import { SUPABASE_ICON, SUPABASE_ICON_COLOR } from './icon.ts';
import { DEPLOY_UPLOAD_TOOL, SERVICE_ID, TOOL } from './identity.ts';
import { supabaseToolTitles } from './tool-titles.ts';
import { supabaseTools } from './tools.ts';
import { supabaseExamples } from './examples.ts';
import { partsOfSupabase, supabaseToolActions } from './parts.ts';
import { supabaseResourceTypes } from './resource-types.ts';

// SDK 6: the actions sit next to this module (`src/actions.yaml`) ; `catalogPathNextTo` keeps
// the path a filesystem path the bundler leaves alone (docs/handbook/plugin-sdk.md).
export const supabaseActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  supabaseResourceTypes,
);

export const supabasePlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'Supabase',
  icon: SUPABASE_ICON,
  iconColor: SUPABASE_ICON_COLOR,
  version: '8.3.0',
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
  credential: supabaseCredential,
  resourceTypes: supabaseResourceTypes,
  actions: supabaseActions,
  toolActions: supabaseToolActions,
  parts: partsOfSupabase,
  execute: executeSupabase,
  discoverResources: discoverSupabaseResources,
  // A listing of preview branches reveals the branches opened since the last
  // discovery (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
  resourceRevealingTools: [TOOL.listBranches],
  // A deploy link : one file deployed up the host's upload door (spec §4.1 quinquies).
  objectUpload: {
    linkTool: TOOL.createDeployLink,
    uploadTool: DEPLOY_UPLOAD_TOOL,
    put: putSupabaseDeploy,
  },
});

export default supabasePlugin;

export { supabaseCredential, supabaseTools };
export { MAX_DISCOVERED_PROJECTS } from './execute.ts';
export { DEPLOY_UPLOAD_TOOL, SERVICE_ID, SUPABASE_API_BASE, TOOL, projectUrl } from './identity.ts';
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
