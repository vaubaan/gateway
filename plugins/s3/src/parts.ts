/**
 * How the `s3` plugin splits a call into parts (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec : docs/spec/gateway-risk-model.md §3 (parts), §7 (splitting a call).
 *
 * Pure. Each call is one part on the bucket it acts in, its action named by what it does:
 *
 *   s3__list_objects    s3.object-list
 *   s3__put_object      s3.object-write
 *   s3__presign_get     s3.read-link
 *   s3__delete_object   s3.object-delete
 *   s3__create_upload_link  s3.object-write  (the upload up the link is not decided again)
 *
 * A delete is its own action, never a write as well, and a read link is never a list.
 */

import { declinedOf, type PartsOutcome, type Resource } from '@vaubaan/plugin-sdk';

import { readS3Call } from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { BUCKET_TYPE } from './resource-types.ts';

export const ACTION = {
  list: `${SERVICE_ID}.object-list`,
  write: `${SERVICE_ID}.object-write`,
  readLink: `${SERVICE_ID}.read-link`,
  delete: `${SERVICE_ID}.object-delete`,
} as const;

const ACTION_OF_TOOL: Readonly<Record<string, string>> = {
  [TOOL.listObjects]: ACTION.list,
  [TOOL.putObject]: ACTION.write,
  [TOOL.presignGet]: ACTION.readLink,
  [TOOL.deleteObject]: ACTION.delete,
  [TOOL.createUploadLink]: ACTION.write,
};

export function partsOfS3(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const action = ACTION_OF_TOOL[tool];
  if (action === undefined) return { declined: `unknown tool '${tool}'` };
  const call = readS3Call(tool, args, resources);
  if ('denied' in call) return declinedOf(call);
  return { parts: [{ type: BUCKET_TYPE, resource: call.bucket, action }] };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const s3ToolActions: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries(ACTION_OF_TOOL).map(([tool, action]) => [tool, [action]]),
);
