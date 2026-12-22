/**
 * The resource tree of the `onedrive` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the Microsoft account, which no call acts on. Under it, the drive or folder: the
 * whole OneDrive of the account, or, while the account's Folders setting names some, one per
 * folder, every call proven under it. A person sorts them by name (`OneDrive / Clients / *`);
 * no default rule guesses which folder matters.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, DRIVE_TYPE } from './identity.ts';

export const oneDriveResourceTypes: readonly ResourceType[] = [
  { id: ACCOUNT_TYPE, word: { one: 'microsoft account', other: 'microsoft accounts' } },
  {
    id: DRIVE_TYPE,
    example: '*@contoso.com',
    word: { one: 'drive or folder', other: 'drives or folders' },
    parent: ACCOUNT_TYPE,
    narrative:
      'The OneDrive of the account, or one folder of it and what lies under it. Listing what files are called and reading what they hold are two actions, because a name says what a person works on and a file says what the company keeps. Creating a folder and uploading a file are two more; nothing is shared, deleted or re-permissioned.',
  },
];
