/**
 * Identity of the `s3` service — the one place its ids are written: the service id, the
 * credential and setting fields, the tool names.
 */

import { toolPrefixFor } from '@vaubaan/plugin-sdk';

/** The service id. */
export const SERVICE_ID = 's3';

/** The fields of the `api-key` credential (`credential.ts`), read by `s3Account`. */
export const FIELD = {
  endpoint: 'endpoint',
  region: 'region',
  accessKeyId: 'access_key_id',
  secretAccessKey: 'secret_access_key',
} as const;

/** The service name SigV4 signs with, S3's own (`<date>/<region>/s3/aws4_request`). */
export const SIGV4_SERVICE = 's3';

/** The account setting naming the buckets, for a key that may not list them. */
export const BUCKETS_SETTING = 'buckets';

const prefix = toolPrefixFor(SERVICE_ID);

/** The MCP tool names, `<prefix><verb>_<noun>`. */
export const TOOL = {
  listObjects: `${prefix}list_objects`,
  putObject: `${prefix}put_object`,
  presignGet: `${prefix}presign_get`,
  deleteObject: `${prefix}delete_object`,
  createUploadLink: `${prefix}create_upload_link`,
} as const;

/**
 * The name each upload up a link is audited under (`objectUpload.uploadTool`): not an MCP tool,
 * the upload being decided when its link is made.
 */
export const UPLOAD_TOOL = `${prefix}upload`;
