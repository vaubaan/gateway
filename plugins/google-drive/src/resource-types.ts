/**
 * The resource tree of the `google-drive` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; ADR
 * drive-folder-is-a-resource-proven-by-its-parents).
 *
 * The root is the Google account, which no call acts on. Under it, the drive or folder: the
 * whole drive the account opens, or, while the account's Folders setting names some, one per
 * folder, every call proven under it. A person sorts them by name (`Clients / *`); no default
 * rule guesses which folder matters.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, DRIVE_TYPE } from './identity.ts';

export const googleDriveResourceTypes: readonly ResourceType[] = [
  { id: ACCOUNT_TYPE, word: { one: 'google account', other: 'google accounts' } },
  {
    id: DRIVE_TYPE,
    example: '*@acme.com',
    word: { one: 'drive or folder', other: 'drives or folders' },
    parent: ACCOUNT_TYPE,
    narrative:
      'Everything the account opens in Drive, or one folder of it and what lies under it. Listing what files are called and reading what they hold are two actions, because a name says what a person works on and a file says what the company keeps. Creating a folder and uploading a file are two more; nothing is shared, deleted or re-permissioned.',
  },
];
