/**
 * How the `supabase` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §2.3, §3, §7, §7.2 (free-form SQL read-only).
 * Handbook : docs/handbook/services/supabase.md.
 *
 * Pure. The call is read once, by `classifySupabase` (`classify.ts`), the reading `execute`
 * sends from; each slice gives the actions named by what it touches, on the project (or
 * preview branch) the call names:
 *
 *   any read                                     read-data
 *   + rows of Supabase's managed schemas         + read-managed-schemas
 *   + storage objects, signed URLs               + storage-object-read (+ storage-signed-url-read)
 *   + auth users, edge functions                 + auth-read-users, + functions-read
 *   a migration: tables, rows, policies, roles   migration-write, bulk-row-write, policy-write, …
 *   write_sql: rows alone                        bulk-row-write (any other statement: as a migration)
 *   storage, auth, functions, secrets writes     their own actions
 *   a preview branch deleted or reset            branch-delete, branch-reset
 *   list the mission's projects                  list-projects, on the account
 *
 * Every read also touching `read-data` is what the 5.x pattern `project[**].**.R` did: the port
 * widens no label (the sdk6 test checks every sample against the 5.x classifier).
 */

import { declinedOf, ROOT_UNKNOWN, rootResourceOf } from '@vaubaan/plugin-sdk';
import type { PartsOutcome, Resource, Slice } from '@vaubaan/plugin-sdk';

import { classifySupabase } from './classify.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import {
  ACCOUNT_TYPE,
  PROJECT_KIND_FIELD,
  PROJECT_TYPE,
  supabaseResourceTypes,
} from './resource-types.ts';

// The type ids live beside the tree (`resource-types.ts`), which `parts` reads for the root.
export { ACCOUNT_TYPE, PROJECT_KIND_FIELD, PROJECT_TYPE };

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readData: a('read-data'),
  listProjects: a('list-projects'),
  readManagedSchemas: a('read-managed-schemas'),
  bulkRowWrite: a('bulk-row-write'),
  migrationWrite: a('migration-write'),
  policyWrite: a('policy-write'),
  dbRoleWrite: a('db-role-write'),
  extensionWrite: a('extension-write'),
  branchDelete: a('branch-delete'),
  branchReset: a('branch-reset'),
  storageObjectRead: a('storage-object-read'),
  storageObjectWriteOne: a('storage-object-write-one'),
  storageBulkObjectWrite: a('storage-bulk-object-write'),
  storageSignedUrlRead: a('storage-signed-url-read'),
  bucketWrite: a('bucket-write'),
  storageConfigWrite: a('storage-config-write'),
  authReadUsers: a('auth-read-users'),
  authUserWriteOne: a('auth-user-write-one'),
  authUserCredentialWrite: a('auth-user-credential-write'),
  authGenerateLink: a('auth-generate-link'),
  ssoProviderWrite: a('sso-provider-write'),
  thirdPartyAuthWrite: a('third-party-auth-write'),
  authConfigWrite: a('auth-config-write'),
  functionsRead: a('functions-read'),
  functionsBodyWrite: a('functions-body-write'),
  functionsDeploy: a('functions-deploy'),
  functionSecretWrite: a('function-secret-write'),
} as const;

/** The entity names of a slice below its project, and the ident that follows each. */
function stepsOf(slice: Slice): { name: string; id?: string }[] {
  const steps: { name: string; id?: string }[] = [];
  for (const segment of slice.path.slice(2)) {
    if (segment.kind === 'name') steps.push({ name: segment.value });
    else if (segment.kind === 'ident' && steps.length > 0)
      steps[steps.length - 1]!.id = segment.value;
  }
  return steps;
}

/** The actions of one slice of the reader; `null` when no action names it. */
export function actionsOfSlice(slice: Slice): readonly string[] | null {
  const steps = stepsOf(slice);
  const names = steps.map((s) => s.name);
  const has = (name: string) => names.includes(name);
  const last = steps[steps.length - 1];
  if (slice.action === 'R') {
    const out: string[] = [ACTION.readData];
    if (steps[0]?.name === 'schema' && steps[0].id === 'managed' && has('row')) {
      out.push(ACTION.readManagedSchemas);
    }
    if (has('object')) out.push(ACTION.storageObjectRead);
    if (has('signed-url')) out.push(ACTION.storageSignedUrlRead);
    if (steps[0]?.name === 'user') out.push(ACTION.authReadUsers);
    if (steps[0]?.name === 'edge-function') out.push(ACTION.functionsRead);
    return out;
  }
  if (last === undefined) return null;
  switch (last.name) {
    case 'table':
      return [ACTION.migrationWrite];
    case 'row':
      return last.id === 'bulk' ? [ACTION.bulkRowWrite] : null;
    case 'policy':
      return [ACTION.policyWrite];
    case 'db-role':
      return [ACTION.dbRoleWrite];
    case 'extension':
      return [ACTION.extensionWrite];
    case 'delete':
      return has('branch') ? [ACTION.branchDelete] : null;
    case 'reset':
      return has('branch') ? [ACTION.branchReset] : null;
    case 'storage-config':
      return [ACTION.storageConfigWrite];
    case 'bucket':
      return [ACTION.bucketWrite];
    case 'object':
      if (last.id === 'bulk') return [ACTION.storageBulkObjectWrite];
      return last.id === 'one' ? [ACTION.storageObjectWriteOne] : null;
    case 'auth-config':
      return [ACTION.authConfigWrite];
    case 'sso-provider':
      return [ACTION.ssoProviderWrite];
    case 'third-party-auth':
      return [ACTION.thirdPartyAuthWrite];
    case 'user':
      return last.id === 'one' ? [ACTION.authUserWriteOne] : null;
    case 'credential':
      return [ACTION.authUserCredentialWrite];
    case 'link':
      return [ACTION.authGenerateLink];
    case 'edge-function':
      return [ACTION.functionsBodyWrite];
    case 'function-deployment':
      return [ACTION.functionsDeploy];
    case 'function-secret':
      return [ACTION.functionSecretWrite];
    default:
      return null;
  }
}

/** The account's projects and preview branches, never its root. */
export function projectsOf(resources: readonly Resource[]): Resource[] {
  return resources.filter(
    (r) => r.service === SERVICE_ID && (r.type ?? PROJECT_TYPE) === PROJECT_TYPE,
  );
}

export function partsOfSupabase(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const read = classifySupabase(tool, args, resources);
  // The classifier returns the project's refusal whole, its unknown value with it.
  if ('denied' in read) return declinedOf(read);
  if (tool === TOOL.listProjects) {
    // The mission's projects, answered by the gateway: a root action.
    const root = rootResourceOf(resources, supabaseResourceTypes);
    if (root === undefined) return { declined: ROOT_UNKNOWN };
    return { parts: [{ type: ACCOUNT_TYPE, resource: root.ref, action: ACTION.listProjects }] };
  }
  const each = read.slices.map(actionsOfSlice);
  if (each.includes(null) || each.length === 0) {
    return { declined: `${tool}: no action of the plugin names this call` };
  }
  const project = read.slices[0]!.path[1];
  if (project?.kind !== 'ident') return { declined: `${tool}: no project to answer for` };
  return {
    parts: [...new Set(each.flatMap((actions) => actions ?? []))].map((action) => ({
      type: PROJECT_TYPE,
      resource: project.value,
      action,
    })),
  };
}

const R = ACTION.readData;

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const supabaseToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listProjects]: [ACTION.listProjects],
  [TOOL.getProject]: [R],
  [TOOL.getAnonKey]: [R],
  [TOOL.listTables]: [R],
  [TOOL.listMigrations]: [R],
  [TOOL.executeSql]: [R, ACTION.readManagedSchemas],
  [TOOL.getAdvisors]: [R],
  [TOOL.applyMigration]: [
    ACTION.migrationWrite,
    ACTION.bulkRowWrite,
    ACTION.policyWrite,
    ACTION.dbRoleWrite,
    ACTION.extensionWrite,
  ],
  // The same five actions as a migration (ADR free-sql-writes-read-by-the-migration-reader).
  [TOOL.writeSql]: [
    ACTION.bulkRowWrite,
    ACTION.migrationWrite,
    ACTION.policyWrite,
    ACTION.dbRoleWrite,
    ACTION.extensionWrite,
  ],
  [TOOL.listBranches]: [R],
  [TOOL.getBranch]: [R],
  [TOOL.deleteBranch]: [ACTION.branchDelete],
  [TOOL.resetBranch]: [ACTION.branchReset],
  [TOOL.listBuckets]: [R],
  [TOOL.getStorageConfig]: [R],
  [TOOL.updateStorageConfig]: [ACTION.storageConfigWrite],
  [TOOL.createBucket]: [ACTION.bucketWrite],
  [TOOL.updateBucket]: [ACTION.bucketWrite],
  [TOOL.deleteBucket]: [ACTION.bucketWrite, ACTION.storageBulkObjectWrite],
  [TOOL.listObjects]: [R, ACTION.storageObjectRead],
  [TOOL.uploadObject]: [ACTION.storageObjectWriteOne],
  [TOOL.deleteObject]: [ACTION.storageObjectWriteOne],
  [TOOL.createSignedUrl]: [R, ACTION.storageObjectRead, ACTION.storageSignedUrlRead],
  [TOOL.getAuthConfig]: [R],
  [TOOL.updateAuthConfig]: [ACTION.authConfigWrite],
  [TOOL.listSsoProviders]: [R],
  [TOOL.getSsoProvider]: [R],
  [TOOL.createSsoProvider]: [ACTION.ssoProviderWrite],
  [TOOL.updateSsoProvider]: [ACTION.ssoProviderWrite],
  [TOOL.deleteSsoProvider]: [ACTION.ssoProviderWrite],
  [TOOL.listThirdPartyAuth]: [R],
  [TOOL.getThirdPartyAuth]: [R],
  [TOOL.createThirdPartyAuth]: [ACTION.thirdPartyAuthWrite],
  [TOOL.deleteThirdPartyAuth]: [ACTION.thirdPartyAuthWrite],
  [TOOL.listUsers]: [R, ACTION.authReadUsers],
  [TOOL.getUser]: [R, ACTION.authReadUsers],
  [TOOL.createUser]: [ACTION.authUserWriteOne, ACTION.authUserCredentialWrite],
  [TOOL.updateUser]: [ACTION.authUserWriteOne, ACTION.authUserCredentialWrite],
  [TOOL.deleteUser]: [ACTION.authUserWriteOne],
  [TOOL.generateLink]: [ACTION.authGenerateLink],
  [TOOL.listFunctions]: [R, ACTION.functionsRead],
  [TOOL.getFunction]: [R, ACTION.functionsRead],
  [TOOL.getFunctionBody]: [R, ACTION.functionsRead],
  [TOOL.listFunctionSecrets]: [R],
  [TOOL.createFunction]: [ACTION.functionsBodyWrite],
  [TOOL.updateFunction]: [ACTION.functionsBodyWrite],
  [TOOL.deleteFunction]: [ACTION.functionsBodyWrite],
  [TOOL.deployFunction]: [ACTION.functionsDeploy, ACTION.functionsBodyWrite],
  [TOOL.createFunctionSecrets]: [ACTION.functionSecretWrite],
  [TOOL.deleteFunctionSecrets]: [ACTION.functionSecretWrite],
};
