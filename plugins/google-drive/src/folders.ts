/**
 * The folders an account is limited to: the account setting `folders`, and
 * the ref of the resource each one becomes.
 *
 * ADR      : docs/decisions/drive-folder-is-a-resource-proven-by-its-parents.md.
 * Handbook : docs/handbook/services/google-drive.md ("Folders").
 *
 * The owner pastes folder links or ids, separated by spaces or commas. A
 * folder's resource ref is the drive's ref, `/`, then the folder id
 * (`alice~acme.com/1A2b3C`). The setting is read at every call: a folder it no
 * longer names is refused before discovery stales its resource.
 */

import {
  accountSettingOf,
  type AccountSetting,
  type AccountSettingValues,
} from '@vaubaan/plugin-sdk';

import { fileId } from './identifiers.ts';
import { ROOT_FOLDER } from './identity.ts';

/** The name of the setting. */
export const FOLDERS_SETTING = 'folders';

const DRIVE_HOSTS = new Set(['drive.google.com', 'docs.google.com']);

export const googleDriveAccountSettings: readonly AccountSetting[] = [
  {
    name: FOLDERS_SETTING,
    label: 'Folders',
    help: "Links or ids of the folders this account reaches, separated by spaces or commas; each becomes a resource, and the whole drive no longer is one. Open the folder in Drive and copy the address bar's link.",
    placeholder: 'https://drive.google.com/drive/folders/1A2b3C…',
    pattern: '^[^\\s,]+([\\s,]+[^\\s,]+)*$',
    default: 'the whole drive',
  },
];

/**
 * The folder id an entry names: a bare Drive id, or a Drive link
 * (`…/folders/<id>`, or `?id=<id>`). `root` is never a folder of the
 * setting: the whole drive is the empty setting. Pure; `null` otherwise.
 */
export function folderIdOfEntry(entry: string): string | null {
  if (!entry.includes('/')) {
    const id = fileId(entry);
    return id === ROOT_FOLDER ? null : id;
  }
  let url: URL;
  try {
    url = new URL(entry);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !DRIVE_HOSTS.has(url.hostname)) return null;
  const segments = url.pathname.split('/');
  const at = segments.indexOf('folders');
  const raw = at >= 0 ? segments[at + 1] : url.searchParams.get('id');
  const id = fileId(raw);
  return id === ROOT_FOLDER ? null : id;
}

/** The setting's entries, read: the folder ids, and the entries that name none. Pure. */
export function readFolders(value: string | undefined): {
  readonly ids: readonly string[];
  readonly invalid: readonly string[];
} {
  const ids: string[] = [];
  const invalid: string[] = [];
  for (const entry of (value ?? '').split(/[\s,]+/)) {
    if (entry === '') continue;
    const id = folderIdOfEntry(entry);
    if (id === null) invalid.push(entry);
    else if (!ids.includes(id)) ids.push(id);
  }
  return { ids, invalid };
}

/** The folder ids the account's current setting names. Pure. */
export function allowedFolders(holder: {
  readonly settings?: AccountSettingValues;
}): readonly string[] {
  return readFolders(accountSettingOf(holder, FOLDERS_SETTING)).ids;
}

/** The ref of a folder's resource: the drive's ref, `/`, the folder id. */
export function folderRefOf(driveRef: string, folder: string): string {
  return `${driveRef}/${folder}`;
}

/** A resource ref split: the drive's ref, and the folder id (`null` for the whole drive). */
export function splitRef(ref: string): { readonly drive: string; readonly folder: string | null } {
  const slash = ref.indexOf('/');
  return slash === -1
    ? { drive: ref, folder: null }
    : { drive: ref.slice(0, slash), folder: ref.slice(slash + 1) };
}
