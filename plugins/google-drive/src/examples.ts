/**
 * Representative calls of every tool (`ServicePlugin.examples`): the samples
 * the plugin's tests run through the kit and the site classifies when it
 * builds. At least one per tool, none landing on the fallback.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, DRIVE_TYPE, SERVICE_ID, TOOL } from './identity.ts';

/** The account's root: the account itself, named by its address. */
export const EXAMPLE_ACCOUNT: Resource = {
  service: SERVICE_ID,
  ref: 'alice@acme.example',
  displayName: 'Alice <alice@acme.example>',
  type: ACCOUNT_TYPE,
};

export const EXAMPLE_DRIVE: Resource = {
  service: SERVICE_ID,
  ref: 'alice~acme.example',
  displayName: 'Alice <alice@acme.example>',
  metadata: { account_email: 'alice@acme.example' },
  type: DRIVE_TYPE,
  parent: EXAMPLE_ACCOUNT.ref,
};
export const EXAMPLE_OTHER_DRIVE: Resource = {
  service: SERVICE_ID,
  ref: 'bob~acme.example',
  displayName: 'Bob <bob@acme.example>',
  metadata: { account_email: 'bob@acme.example' },
  type: DRIVE_TYPE,
  parent: 'bob@acme.example',
};

/** A folder of Alice's drive the owner named in the account's Folders setting. */
export const EXAMPLE_FOLDER: Resource = {
  service: SERVICE_ID,
  ref: 'alice~acme.example/1FoLdEr_x-2',
  displayName: 'My Drive / Clients / Acme (alice@acme.example)',
  metadata: { account_email: 'alice@acme.example', folder_id: '1FoLdEr_x-2' },
  type: DRIVE_TYPE,
  parent: EXAMPLE_ACCOUNT.ref,
};

export const googleDriveExamples: ToolSamples = samplesOn([EXAMPLE_ACCOUNT, EXAMPLE_DRIVE], {
  [TOOL.listFolder]: [
    { args: { drive: EXAMPLE_DRIVE.ref } },
    { args: { drive: 'alice~acme.example', folderId: '1FoLdEr_x-2' } },
    // No drive named: never deduced, not even the account's only one.
    { args: { folderId: 'root' }, expectDenied: true },
    // Two drives: the call lists the one it names.
    {
      args: { drive: EXAMPLE_DRIVE.ref, folderId: 'root' },
      resources: [EXAMPLE_ACCOUNT, EXAMPLE_DRIVE, EXAMPLE_OTHER_DRIVE],
    },
  ],
  [TOOL.searchFiles]: [
    { args: { drive: EXAMPLE_DRIVE.ref, query: 'quarterly report' } },
    // A folder of the drive: the search is kept under it.
    {
      args: { drive: EXAMPLE_FOLDER.ref, query: 'quarterly report' },
      resources: [EXAMPLE_ACCOUNT, EXAMPLE_FOLDER],
    },
  ],
  [TOOL.readFile]: [
    { args: { drive: EXAMPLE_DRIVE.ref, fileId: '1AbCdEfGh_ijk-LmN' } },
    {
      args: { drive: 'alice~acme.example/1FoLdEr_x-2', fileId: '1AbCdEfGh_ijk-LmN' },
      resources: [EXAMPLE_ACCOUNT, EXAMPLE_DRIVE, EXAMPLE_FOLDER],
    },
    { args: { drive: 'carol~acme.example', fileId: '1AbCdEfGh_ijk-LmN' }, expectDenied: true },
  ],
  [TOOL.uploadFile]: [
    {
      args: {
        drive: EXAMPLE_DRIVE.ref,
        name: 'notes.md',
        content: '# Notes\n',
        mimeType: 'text/markdown',
        folderId: '1FoLdEr_x-2',
      },
    },
  ],
  [TOOL.createFolder]: [
    { args: { drive: EXAMPLE_DRIVE.ref, name: 'Reports 2026', parentId: 'root' } },
  ],
});
