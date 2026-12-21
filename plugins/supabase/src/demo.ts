/**
 * The demo data and use cases of the `supabase` plugin (SDK 6, `definePluginDemo`; risk model
 * §4.6). The test kit replays each use case on the demo data and counts the calls of a busy
 * day per action; the default limits of `actions.yaml` are sized from them
 * (docs/handbook/services/supabase.md, "Use cases and default limits"). Every name is invented.
 */
import { ACCOUNT_ROOT_REF, definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { ACCOUNT_TYPE, PROJECT_KIND_FIELD, PROJECT_TYPE } from './parts.ts';

const PROD = 'lumenprodqwertyuiopas';
const STAGING = 'lumenstagingasdfghjkl';
const PREVIEW = 'lumenpreviewzxcvbnmqw';

const prod = { project_ref: PROD };
const staging = { project_ref: STAGING };
const preview = { project_ref: PREVIEW };

export const supabaseDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT_ROOT_REF, name: 'Supabase account' },
    {
      type: PROJECT_TYPE,
      ref: PROD,
      name: 'Lumen / app',
      parent: ACCOUNT_ROOT_REF,
      fields: { [PROJECT_KIND_FIELD]: 'main' },
    },
    {
      type: PROJECT_TYPE,
      ref: STAGING,
      name: 'Lumen / app-staging',
      parent: ACCOUNT_ROOT_REF,
      fields: { [PROJECT_KIND_FIELD]: 'main' },
    },
    {
      type: PROJECT_TYPE,
      ref: PREVIEW,
      name: 'Lumen / app-staging / feature/billing',
      parent: ACCOUNT_ROOT_REF,
      fields: { [PROJECT_KIND_FIELD]: 'preview' },
      metadata: { parent_project_ref: STAGING, git_branch: 'feature/billing', persistent: false },
    },
  ],
  useCases: [
    {
      id: 'investigate-a-bug',
      title: 'Find the projects, read the tables and query the rows behind a support ticket',
      runsPerBusyDay: 15,
      calls: [
        { tool: TOOL.listProjects, args: {} },
        { tool: TOOL.listTables, args: { ...prod, schemas: ['public'] } },
        { tool: TOOL.executeSql, args: { ...prod, query: 'select * from orders limit 20;' } },
        { tool: TOOL.executeSql, args: { ...prod, query: 'select count(*) from orders;' } },
        { tool: TOOL.getAdvisors, args: { ...prod, type: 'performance' } },
      ],
    },
    {
      id: 'check-who-signed-in',
      title: 'Read the auth users and sessions of the app',
      runsPerBusyDay: 6,
      calls: [
        {
          tool: TOOL.executeSql,
          args: { ...prod, query: 'select id, last_sign_in_at from auth.users limit 20;' },
        },
        { tool: TOOL.listUsers, args: prod },
        { tool: TOOL.getUser, args: { ...prod, user_id: 'u-ines' } },
      ],
    },
    {
      id: 'ship-a-schema-change',
      title: 'Apply a migration on staging, then on the preview branch of its pull request',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.listMigrations, args: staging },
        {
          tool: TOOL.applyMigration,
          args: { ...staging, name: 'add-invoices', query: 'create table invoices(id int);' },
        },
        {
          tool: TOOL.applyMigration,
          args: { ...preview, name: 'add-invoices', query: 'create table invoices(id int);' },
        },
      ],
    },
    {
      id: 'correct-rows-after-a-ticket',
      title: 'Correct the rows a support ticket points at, without a migration',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.executeSql, args: { ...prod, query: 'select * from orders where id = 42;' } },
        {
          tool: TOOL.writeSql,
          args: { ...prod, query: "update orders set status = 'refunded' where id = 42;" },
        },
      ],
    },
    {
      id: 'backfill-and-secure-a-table',
      title: 'Backfill a column and add its row-level security policy in one migration',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.applyMigration,
          args: {
            ...staging,
            name: 'rls-invoices',
            query:
              'update invoices set status = 1; create policy own on invoices using (auth.uid() = owner);',
          },
        },
      ],
    },
    {
      id: 'set-up-the-database',
      title: 'Grant a role and enable an extension on a new project',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.applyMigration,
          args: { ...staging, name: 'grant', query: 'grant select on invoices to anon;' },
        },
        {
          tool: TOOL.applyMigration,
          args: { ...staging, name: 'vector', query: 'create extension if not exists vector;' },
        },
      ],
    },
    {
      id: 'review-a-preview-branch',
      title: 'Check the preview branch of a pull request, reset it, or delete it once merged',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listBranches, args: staging },
        { tool: TOOL.getBranch, args: preview },
        { tool: TOOL.resetBranch, args: preview },
        { tool: TOOL.deleteBranch, args: preview },
      ],
    },
    {
      id: 'manage-uploads',
      title: 'List, upload, share and remove files of the uploads bucket',
      runsPerBusyDay: 8,
      calls: [
        { tool: TOOL.listBuckets, args: prod },
        { tool: TOOL.listObjects, args: { ...prod, bucket: 'uploads' } },
        {
          tool: TOOL.uploadObject,
          args: { ...prod, bucket: 'uploads', path: 'docs/terms.pdf', content_base64: 'AA' },
        },
        {
          tool: TOOL.createSignedUrl,
          args: { ...prod, bucket: 'uploads', path: 'docs/terms.pdf' },
        },
        { tool: TOOL.deleteObject, args: { ...prod, bucket: 'uploads', path: 'docs/old.pdf' } },
      ],
    },
    {
      id: 'set-up-storage',
      title: 'Create a bucket, change its settings and the storage limits, drop an old bucket',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getStorageConfig, args: staging },
        { tool: TOOL.createBucket, args: { ...staging, id: 'avatars', name: 'avatars' } },
        { tool: TOOL.updateBucket, args: { ...staging, id: 'avatars' } },
        { tool: TOOL.updateStorageConfig, args: { ...staging, config: {} } },
        { tool: TOOL.deleteBucket, args: { ...staging, id: 'tmp' } },
      ],
    },
    {
      id: 'help-a-locked-out-user',
      title: 'Send a magic link, fix an email, or create and remove a test user',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.getUser, args: { ...prod, user_id: 'u-ines' } },
        {
          tool: TOOL.generateLink,
          args: { ...prod, email: 'ines@clients.example', type: 'magiclink' },
        },
        { tool: TOOL.updateUser, args: { ...prod, user_id: 'u-ines', email: 'ines@new.example' } },
        { tool: TOOL.createUser, args: { ...staging, email: 'qa@lumen.example' } },
        { tool: TOOL.deleteUser, args: { ...staging, user_id: 'u-qa' } },
      ],
    },
    {
      id: 'configure-sign-in',
      title: 'Change the auth settings, an SSO provider and a third-party auth',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getAuthConfig, args: staging },
        { tool: TOOL.updateAuthConfig, args: { ...staging, config: {} } },
        { tool: TOOL.listSsoProviders, args: staging },
        { tool: TOOL.getSsoProvider, args: { ...staging, provider_id: 'sso-lumen' } },
        { tool: TOOL.createSsoProvider, args: { ...staging, type: 'saml' } },
        { tool: TOOL.updateSsoProvider, args: { ...staging, provider_id: 'sso-lumen' } },
        { tool: TOOL.deleteSsoProvider, args: { ...staging, provider_id: 'sso-old' } },
        { tool: TOOL.listThirdPartyAuth, args: staging },
        { tool: TOOL.getThirdPartyAuth, args: { ...staging, tpa_id: 'tpa-1' } },
        { tool: TOOL.createThirdPartyAuth, args: { ...staging, type: 'oidc' } },
        { tool: TOOL.deleteThirdPartyAuth, args: { ...staging, tpa_id: 'tpa-old' } },
      ],
    },
    {
      id: 'ship-an-edge-function',
      title: 'Read, edit and deploy an edge function, and set its secret',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.listFunctions, args: staging },
        { tool: TOOL.getFunction, args: { ...staging, function_slug: 'send-receipt' } },
        { tool: TOOL.getFunctionBody, args: { ...staging, function_slug: 'send-receipt' } },
        { tool: TOOL.updateFunction, args: { ...staging, function_slug: 'send-receipt' } },
        {
          tool: TOOL.deployFunction,
          args: {
            ...staging,
            slug: 'send-receipt',
            entrypoint_path: 'index.ts',
            files: [{ name: 'index.ts', content: 'x' }],
          },
        },
        { tool: TOOL.listFunctionSecrets, args: staging },
      ],
    },
    {
      id: 'start-or-retire-a-function',
      title: 'Create a new edge function with its secret, or retire an old one',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.createFunction, args: { ...staging, slug: 'export-csv', body: 'x' } },
        {
          tool: TOOL.createFunctionSecrets,
          args: { ...staging, secrets: [{ name: 'EXPORT_KEY', value: 'v' }] },
        },
        { tool: TOOL.deleteFunction, args: { ...staging, function_slug: 'old-hook' } },
        { tool: TOOL.deleteFunctionSecrets, args: { ...staging, names: ['OLD_KEY'] } },
      ],
    },
    {
      id: 'hand-the-keys-to-the-frontend',
      title: 'Read the project settings and its anon key for the app',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getProject, args: prod },
        { tool: TOOL.getAnonKey, args: prod },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default supabaseDemo;
