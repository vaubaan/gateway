/**
 * `@vaubaan/plugin-onedrive` — OneDrive, personal or for work or school,
 * through Microsoft Graph v1.0, with an access token the instance obtains at
 * Microsoft.
 *
 * Spec     : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADR      : docs/decisions/local-instance-carries-installed-oauth-clients.md.
 * Handbook : docs/handbook/services/onedrive.md ; guide : plugins/onedrive/README.md.
 *
 * Credential : `oauth2` whose client is the instance's source for
 * `microsoft` (`broker: { provider: 'microsoft' }`). Discovery yields one
 * resource per account, its drive, or one per folder the owner names in the
 * `folders` setting (ADR drive-folder-is-a-resource-proven-by-its-parents).
 * The YAML catalog is loaded here, once.
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadActionsYaml,
  loadCatalogFile,
} from '@vaubaan/plugin-sdk';

import { classifyOneDrive } from './classify.ts';
import { oneDriveCredential } from './credential.ts';
import { oneDriveDataModel } from './data-model.ts';
import { oneDriveToolActions, partsOfOneDrive } from './parts.ts';
import { oneDrivePaths } from './paths.ts';
import { oneDriveResourceTypes } from './resource-types.ts';
import { oneDriveExamples } from './examples.ts';
import { discoverOneDriveResources, executeOneDrive } from './execute.ts';
import { oneDriveAccountSettings } from './folders.ts';
import { ONEDRIVE_ICON, ONEDRIVE_ICON_COLOR } from './icon.ts';
import { EXCLUDED_TOOLS, SERVICE_ID } from './identity.ts';
import { oneDriveToolTitles, oneDriveTools } from './tools.ts';

// `catalogPathNextTo` keeps the path a filesystem path the bundler leaves alone
// (docs/handbook/plugin-sdk.md).
export const oneDriveCatalog = loadCatalogFile(catalogPathNextTo(import.meta.url));

// SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts).
export const oneDriveActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  oneDriveResourceTypes,
);

export const oneDrivePlugin = definePlugin({
  id: SERVICE_ID,
  displayName: 'OneDrive',
  icon: ONEDRIVE_ICON,
  iconColor: ONEDRIVE_ICON_COLOR,
  // Always equal to `version` in this plugin's package.json (a test checks it).
  version: '2.0.0',
  description:
    'OneDrive through Microsoft Graph: list folders, search and read text files, upload new files and create folders. No sharing, no deletion.',
  summary:
    "One account is one Microsoft account, personal or for work or school, signed in at Microsoft with nothing to create or paste; one resource is its OneDrive or, once the owner names folders in the account's settings, one resource per folder, every call proven under it. A mission reads what files are called and what they hold as two permissions, and creating folders and uploading files as two more; nothing is shared or deleted. An organisation's policy may ask an administrator to consent to the app first.",
  manualRevocation:
    'At account.microsoft.com (personal) or myapps.microsoft.com (work or school), open the apps you gave access to and remove the app this gateway signed you in with.',
  docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/onedrive.md',
  tools: oneDriveTools,
  toolTitles: oneDriveToolTitles,
  excludedTools: EXCLUDED_TOOLS,
  examples: oneDriveExamples,
  dataModel: oneDriveDataModel,
  paths: oneDrivePaths,
  catalog: oneDriveCatalog.catalog,
  credential: oneDriveCredential,
  accountSettings: oneDriveAccountSettings,
  classify: classifyOneDrive,
  resourceTypes: oneDriveResourceTypes,
  actions: oneDriveActions,
  toolActions: oneDriveToolActions,
  parts: partsOfOneDrive,
  execute: executeOneDrive,
  discoverResources: discoverOneDriveResources,
});

// The gateway registers a plugin through its default export.
export default oneDrivePlugin;

export { driveRefOutsideGrammar } from './classify.ts';
export { classifyOneDrive, oneDriveDataModel, oneDrivePaths, oneDriveTools, oneDriveToolTitles };
export { DRIVE_MISSING, readDriveCall, resolveDrive, type DriveCall } from './call.ts';
export { REQUIRED_PERMISSIONS, missingScopes, oneDriveCredential } from './credential.ts';
export {
  EXAMPLE_DRIVE,
  EXAMPLE_FOLDER,
  EXAMPLE_OTHER_DRIVE,
  oneDriveExamples,
} from './examples.ts';
export {
  FOLDERS_SETTING,
  allowedFolders,
  folderOfEntry,
  folderRefOf,
  oneDriveAccountSettings,
  readFolders,
  splitRef,
} from './folders.ts';
export { MAX_FOLDER_DEPTH, Placer } from './place.ts';
export {
  ADDRESS_OUTSIDE_GRAMMAR,
  ITEM_FIELDS,
  NO_ADDRESS,
  PROFILE_REFUSED,
  discoverOneDriveResources,
  executeOneDrive,
  outsideFolder,
} from './execute.ts';
export {
  accountAddress,
  downloadUrl,
  driveRefFromArgument,
  driveRefOf,
  itemId,
  itemName,
  odataString,
  pathSegment,
  textMimeType,
} from './identifiers.ts';
export { BROKER_PROVIDER, GRAPH_API_BASE, SCOPES, SERVICE_ID, TOOL } from './identity.ts';
export { MAX_PAGE_SIZE, MAX_READ_BYTES, MAX_UPLOAD_BYTES } from './tools.ts';
export { ACTION, oneDriveToolActions, partsOfOneDrive } from './parts.ts';
export { oneDriveResourceTypes } from './resource-types.ts';
export { ACCOUNT_TYPE, DRIVE_TYPE } from './identity.ts';
