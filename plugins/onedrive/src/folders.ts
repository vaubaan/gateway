/**
 * The folders an account is limited to: the account setting `folders`, and
 * the ref of the resource each one becomes.
 *
 * ADR      : docs/decisions/drive-folder-is-a-resource-proven-by-its-parents.md.
 * Handbook : docs/handbook/services/onedrive.md ("Folders").
 *
 * The owner pastes, separated by spaces or commas, the address of the folder
 * as OneDrive shows it, or its item id. A personal OneDrive address carries
 * the item id (`?id=D4648F06C91D9D3D%2154927`); a work or school one carries
 * the folder's path (`?id=%2Fpersonal%2Falice_contoso_com%2FDocuments%2FClients`),
 * resolved at Graph. A folder's resource ref is the drive's ref, `/`, then its
 * item id with `!` written `.` (the slice grammar has no `!`; an item id has
 * no `.`). The setting is read at every call: a folder it no longer names is
 * refused before discovery stales its resource.
 */

import {
  accountSettingOf,
  type AccountSetting,
  type AccountSettingValues,
} from '@vaubaan/plugin-sdk';

import { itemId } from './identifiers.ts';
import { ROOT_FOLDER } from './identity.ts';

/** The name of the setting. */
export const FOLDERS_SETTING = 'folders';

export const oneDriveAccountSettings: readonly AccountSetting[] = [
  {
    name: FOLDERS_SETTING,
    label: 'Folders',
    help: "Addresses or item ids of the folders this account reaches, separated by spaces or commas; each becomes a resource, and the whole drive no longer is one. Open the folder in OneDrive and copy the address bar's link.",
    placeholder: 'https://contoso-my.sharepoint.com/my?id=%2Fpersonal%2F…%2FDocuments%2FClients',
    pattern: '^[^\\s,]+([\\s,]+[^\\s,]+)*$',
    default: 'the whole drive',
  },
];

/** What an entry names: a folder by its item id, or by its path from the top of the drive. */
export type FolderEntry =
  { readonly id: string } | { readonly path: readonly string[]; readonly entry: string };

const MAX_PATH_SEGMENTS = 64;

function isOneDriveHost(host: string): boolean {
  return host === 'onedrive.live.com' || host.endsWith('.sharepoint.com');
}

/** A server-relative path of a personal site (`/personal/<who>/<library>/a/b`) → `[a, b]`. */
function drivePath(value: string): readonly string[] | null {
  const segments = value.split('/');
  // ['', 'personal', '<who>', '<library>', ...the path in the drive]
  if (segments[0] !== '' || segments[1] !== 'personal' || segments.length < 5) return null;
  const path = segments.slice(4);
  if (path.length > MAX_PATH_SEGMENTS) return null;
  // eslint-disable-next-line no-control-regex -- control characters are what this refuses
  const bad = /[\\\u0000-\u001f\u007f"*:<>?|#%]/;
  return path.every((s) => s !== '' && s !== '.' && s !== '..' && !bad.test(s)) ? path : null;
}

/** What one entry of the setting names, or `null`. `root` never: the whole drive is the empty setting. Pure. */
export function folderOfEntry(entry: string): FolderEntry | null {
  if (!entry.includes('/')) {
    const id = itemId(entry);
    return id === null || id === ROOT_FOLDER ? null : { id };
  }
  let url: URL;
  try {
    url = new URL(entry);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !isOneDriveHost(url.hostname.toLowerCase())) return null;
  const raw = url.searchParams.get('id') ?? url.searchParams.get('resid');
  if (raw === null) return null;
  if (raw.startsWith('/')) {
    const path = drivePath(raw);
    return path === null ? null : { path, entry };
  }
  const id = itemId(raw);
  return id === null || id === ROOT_FOLDER ? null : { id };
}

/** The setting's entries, read: what each names, and the entries that name nothing. Pure. */
export function readFolders(value: string | undefined): {
  readonly folders: readonly FolderEntry[];
  readonly invalid: readonly string[];
} {
  const folders: FolderEntry[] = [];
  const invalid: string[] = [];
  for (const entry of (value ?? '').split(/[\s,]+/)) {
    if (entry === '') continue;
    const folder = folderOfEntry(entry);
    if (folder === null) invalid.push(entry);
    else folders.push(folder);
  }
  return { folders, invalid };
}

/** The entries of the account's current setting. Pure. */
export function allowedFolders(holder: {
  readonly settings?: AccountSettingValues;
}): readonly FolderEntry[] {
  return readFolders(accountSettingOf(holder, FOLDERS_SETTING)).folders;
}

/** Whether two item ids name the same item: Graph's ids are compared without their case. */
export function sameItem(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** The ref of a folder's resource: the drive's ref, `/`, the item id with `!` written `.`. */
export function folderRefOf(driveRef: string, folder: string): string {
  return `${driveRef}/${folder.replaceAll('!', '.')}`;
}

/** A resource ref split: the drive's ref, and the folder's item id (`null` for the whole drive). */
export function splitRef(ref: string): { readonly drive: string; readonly folder: string | null } {
  const slash = ref.indexOf('/');
  return slash === -1
    ? { drive: ref, folder: null }
    : { drive: ref.slice(0, slash), folder: ref.slice(slash + 1).replaceAll('.', '!') };
}
