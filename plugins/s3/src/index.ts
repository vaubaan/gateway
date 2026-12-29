/**
 * `@vaubaan/plugin-s3` — an S3-compatible bucket (Cloudflare R2, Tigris, Scaleway, OVH,
 * Backblaze B2, MinIO…): an agent puts a file there and hands another tool a time-limited
 * read link.
 *
 * Spec : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADR  : docs/decisions/an-s3-bucket-hands-the-agent-read-links-only.md,
 *        docs/decisions/an-upload-link-is-a-door-of-the-host.md.
 * Handbook : docs/handbook/services/s3.md.
 */

import { catalogPathNextTo, definePlugin, loadActionsYaml } from '@vaubaan/plugin-sdk';

import { s3AccountSettings, s3Credential } from './credential.ts';
import { discoverS3Resources, executeS3, putS3Upload } from './execute.ts';
import { s3Examples } from './examples.ts';
import { S3_ICON, S3_ICON_COLOR } from './icon.ts';
import { SERVICE_ID, TOOL, UPLOAD_TOOL } from './identity.ts';
import { partsOfS3, s3ToolActions } from './parts.ts';
import { s3ResourceTypes } from './resource-types.ts';
import { s3ToolTitles, s3Tools } from './tools.ts';

export const s3Actions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  s3ResourceTypes,
);

export const s3Plugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'S3-compatible storage',
  icon: S3_ICON,
  iconColor: S3_ICON_COLOR,
  // Always equal to `version` in this plugin's package.json (a test checks it).
  version: '0.2.0',
  description:
    'Put a file of any size in an S3-compatible bucket and hand another tool a time-limited read link.',
  summary:
    "One account is one access key at one S3-compatible endpoint; its resources are the buckets the key reaches. The account's rules put each bucket in a label; a mission picks labels, and may list, put, link or delete files in a bucket as its label's rights allow. A file larger than a call goes up a one-time upload link of the gateway, which streams it to the bucket. No tool hands out a write link of the bucket or the key.",
  manualRevocation: "Delete the access key (R2: the API token) in your storage service's console.",
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/s3.md',
  tools: s3Tools,
  toolTitles: s3ToolTitles,
  examples: s3Examples,
  credential: s3Credential,
  accountSettings: s3AccountSettings,
  resourceTypes: s3ResourceTypes,
  actions: s3Actions,
  toolActions: s3ToolActions,
  parts: partsOfS3,
  execute: executeS3,
  // A file larger than an MCP call: the link tool makes a one-time link of the gateway, which
  // streams the body to `putS3Upload` (ADR an-upload-link-is-a-door-of-the-host).
  objectUpload: { linkTool: TOOL.createUploadLink, uploadTool: UPLOAD_TOOL, put: putS3Upload },
  discoverResources: discoverS3Resources,
});

// The gateway registers a plugin through its default export.
export default s3Plugin;

export { s3Tools, s3ToolTitles };
export {
  readS3Call,
  bucketName,
  isStandardBase64,
  objectKey,
  LINK_TTL_DEFAULT,
  LINK_TTL_MAX,
} from './call.ts';
export { S3_KEYS_PAGE, S3_KEY_PERMISSIONS, s3AccountSettings, s3Credential } from './credential.ts';
export {
  discoverS3Resources,
  executeS3,
  NO_UPLOAD_LINK,
  putS3Upload,
  verifyS3Key,
} from './execute.ts';
export { EXAMPLE_BACKUPS, EXAMPLE_FILES, s3Examples } from './examples.ts';
export { BUCKETS_SETTING, FIELD, SERVICE_ID, TOOL, UPLOAD_TOOL } from './identity.ts';
export { ACTION, partsOfS3, s3ToolActions } from './parts.ts';
export { ACCOUNT_TYPE, BUCKET_TYPE, s3ResourceTypes } from './resource-types.ts';
export { s3Account } from './s3.ts';
