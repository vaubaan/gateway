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
  ref: 'alice@contoso.example',
  displayName: 'Alice <alice@contoso.example>',
  type: ACCOUNT_TYPE,
};

export const EXAMPLE_DRIVE: Resource = {
  service: SERVICE_ID,
  ref: 'alice~contoso.example',
  displayName: 'Alice <alice@contoso.example>',
  metadata: { account_email: 'alice@contoso.example' },
  type: DRIVE_TYPE,
  parent: EXAMPLE_ACCOUNT.ref,
};
export const EXAMPLE_OTHER_DRIVE: Resource = {
  service: SERVICE_ID,
  ref: 'bob~contoso.example',
  displayName: 'Bob <bob@contoso.example>',
  metadata: { account_email: 'bob@contoso.example' },
  type: DRIVE_TYPE,
  parent: 'bob@contoso.example',
};

/** A folder of Alice's OneDrive the owner named in the account's Folders setting. */
export const EXAMPLE_FOLDER: Resource = {
  service: SERVICE_ID,
  ref: 'alice~contoso.example/01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K',
  displayName: 'OneDrive / Clients / Acme (alice@contoso.example)',
  metadata: {
    account_email: 'alice@contoso.example',
    folder_id: '01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K',
  },
  type: DRIVE_TYPE,
  parent: EXAMPLE_ACCOUNT.ref,
};

export const oneDriveExamples: ToolSamples = samplesOn([EXAMPLE_ACCOUNT, EXAMPLE_DRIVE], {
  [TOOL.listFolder]: [
    { args: { drive: EXAMPLE_DRIVE.ref } },
    { args: { drive: 'alice~contoso.example', folderId: '01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K' } },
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
    { args: { drive: EXAMPLE_DRIVE.ref, fileId: 'D4648F06C91D9D3D!54927' } },
    {
      args: { drive: 'carol~contoso.example', fileId: '01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K' },
      expectDenied: true,
    },
  ],
  [TOOL.uploadFile]: [
    {
      args: {
        drive: EXAMPLE_DRIVE.ref,
        name: 'notes.md',
        content: '# Notes\n',
        mimeType: 'text/markdown',
        folderId: '01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K',
      },
    },
  ],
  [TOOL.createFolder]: [
    { args: { drive: EXAMPLE_DRIVE.ref, name: 'Reports 2026', parentId: 'root' } },
  ],
});
