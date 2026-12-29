/**
 * The credential of the `s3` service: an access key at an S3-compatible endpoint, pasted by
 * hand (`api-key`), with the buckets named in an account setting when the key may not list
 * them.
 *
 * The guide follows Cloudflare R2, read on 2026-12-26 at
 * https://developers.cloudflare.com/r2/api/tokens/ (the permission names, the dashboard path,
 * "Object Read & Write" scoped to buckets, which cannot list buckets) and
 * https://developers.cloudflare.com/r2/api/s3/presigned-urls/ (region `auto`, links of 1 s
 * to 7 days). Other S3-compatible services give the same four values in their own console:
 * where each one shows them is the table of docs/handbook/services/s3.md (read 2026-12-29).
 */

import type { AccountSetting, ApiKeyCredentialSpec, TokenPermission } from '@vaubaan/plugin-sdk';

import { verifyS3Key } from './execute.ts';
import { BUCKETS_SETTING, FIELD, TOOL } from './identity.ts';

/** R2's API tokens page: R2 object storage, Overview, Manage API tokens. */
export const S3_KEYS_PAGE = 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens';

export const S3_DOCS = 'https://developers.cloudflare.com/r2/api/tokens/';

/**
 * The permissions the tools use, in R2's words: listing and a read link read objects, putting
 * (in the call or up an upload link) and deleting write them. R2's "Object Read & Write" holds
 * both.
 */
export const S3_KEY_PERMISSIONS: readonly TokenPermission[] = [
  { name: 'Object Read', access: 'read', tools: [TOOL.listObjects, TOOL.presignGet] },
  {
    name: 'Object Read & Write',
    access: 'read-write',
    tools: [TOOL.putObject, TOOL.deleteObject, TOOL.createUploadLink],
  },
];

export const s3Credential: ApiKeyCredentialSpec = {
  kind: 'api-key',
  label: 'access key',
  createUrl: S3_KEYS_PAGE,
  fields: [
    {
      name: FIELD.endpoint,
      label: 'Endpoint',
      secret: false,
      placeholder: 'https://<account-id>.r2.cloudflarestorage.com',
      pattern: '^https://[^/?#@]+/?$',
      help: 'The S3 endpoint, with its base path if any; each call names the bucket. AWS https://s3.<region>.amazonaws.com, Google https://storage.googleapis.com, OVH https://s3.<region>.io.cloud.ovh.net, Supabase https://<ref>.storage.supabase.co/storage/v1/s3, Scaleway https://s3.<region>.scw.cloud.',
    },
    {
      name: FIELD.region,
      label: 'Region',
      secret: false,
      required: false,
      placeholder: 'auto',
      pattern: '^[a-z0-9-]{1,32}$',
      help: 'auto for R2, Google and Tigris; elsewhere the service’s code: AWS eu-west-3, OVH gra (not GRA11), Scaleway fr-par, Supabase the region on the project’s S3 page.',
    },
    {
      name: FIELD.accessKeyId,
      label: 'Access Key ID',
      secret: false,
      pattern: '^[A-Za-z0-9._-]{1,128}$',
    },
    {
      name: FIELD.secretAccessKey,
      label: 'Secret Access Key',
      secret: true,
      help: 'Shown once by the service; never your account password.',
    },
  ],
  guide: {
    steps: [
      { do: 'Sign in to Cloudflare and open R2 object storage.' },
      {
        do: 'Open the API tokens of R2 and create a token.',
        path: ['R2 object storage', 'Overview', 'Manage API tokens', 'Create Account API token'],
        url: S3_KEYS_PAGE,
      },
      {
        do: 'Choose the permission below; for every bucket, or only the buckets the agents will use.',
        path: ['Permissions', 'Object Read & Write'],
      },
      {
        do: 'Create the token, then copy the S3 endpoint, the Access Key ID and the Secret Access Key, and paste them here. The secret is shown once.',
      },
    ],
    reach: {
      what: 'Buckets',
      grant: 'Every bucket the agents will use, with Object Read & Write',
      why: 'This gateway gives a mission only the buckets and actions it names; a key that lacks one means a new key. A token limited to some buckets may not list them: name them in the account’s setting Buckets once connected.',
    },
    permissions: S3_KEY_PERMISSIONS,
    expiry: { kind: 'person-types', recommendedDays: 90 },
    docsUrl: S3_DOCS,
  },
  verify: verifyS3Key,
};

export const s3AccountSettings: readonly AccountSetting[] = [
  {
    name: BUCKETS_SETTING,
    label: 'Buckets',
    help: 'The buckets of a key that may not list them, separated by commas; empty: the buckets the key lists.',
    placeholder: 'agent-files, exports',
    pattern: '^[a-z0-9.,\\s-]{3,2048}$',
  },
];
