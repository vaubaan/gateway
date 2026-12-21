/**
 * How the `onedrive` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/onedrive.md.
 *
 * Pure. The call is read once by `readDriveCall`, the reader `execute` sends from. An account
 * is one Microsoft account, the root; what a mission reaches is under it: the whole drive, or each
 * folder the owner named in the account's Folders setting. Every call is one part on that drive
 * or folder:
 *
 *   list_folder, search_files   onedrive.file-list
 *   read_file                   onedrive.file-read
 *   create_folder               onedrive.folder-create
 *   upload_file                 onedrive.file-upload
 *
 * A new folder or file is no resource of the tree (only the setting makes a folder one): a
 * creation names nothing for the rules to place.
 */

import {
  declinedOf,
  ROOT_UNKNOWN,
  rootResourceOf,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readDriveCall } from './call.ts';
import { DRIVE_TYPE, SERVICE_ID, TOOL } from './identity.ts';
import { oneDriveResourceTypes } from './resource-types.ts';

export { ACCOUNT_TYPE, DRIVE_TYPE } from './identity.ts';

export const ACTION = {
  list: `${SERVICE_ID}.file-list`,
  read: `${SERVICE_ID}.file-read`,
  folderCreate: `${SERVICE_ID}.folder-create`,
  upload: `${SERVICE_ID}.file-upload`,
} as const;

const ACTION_OF_TOOL: Readonly<Record<string, string>> = {
  [TOOL.listFolder]: ACTION.list,
  [TOOL.searchFiles]: ACTION.list,
  [TOOL.readFile]: ACTION.read,
  [TOOL.createFolder]: ACTION.folderCreate,
  [TOOL.uploadFile]: ACTION.upload,
};

export function partsOfOneDrive(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const action = ACTION_OF_TOOL[tool];
  if (action === undefined) return { declined: `unknown tool '${tool}'` };
  // The account's root, listed first by discovery: without it the tree is not the plugin's.
  if (rootResourceOf(resources, oneDriveResourceTypes) === undefined)
    return { declined: ROOT_UNKNOWN };
  const read = readDriveCall(tool, args, resources);
  if ('denied' in read) return declinedOf(read);
  return { parts: [{ type: DRIVE_TYPE, resource: read.call.drive.ref, action }] };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const oneDriveToolActions: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries(ACTION_OF_TOOL).map(([tool, action]) => [tool, [action]]),
);
