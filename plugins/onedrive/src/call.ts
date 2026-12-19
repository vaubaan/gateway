/**
 * The one reader of a `onedrive` call, shared by `classify` and
 * `execute`: what is sent is built from what it returned, never from `args`
 * (ADR plugin-identifiers-one-grammar-for-classify-and-execute).
 *
 * It refuses an argument the tool does not declare, a drive that is not one
 * of the mission's, and any value outside its grammar.
 */

import type { Resource } from '@vaubaan/plugin-sdk';

import { splitRef } from './folders.ts';
import { driveRefFromArgument, itemId, itemName, searchText, textMimeType } from './identifiers.ts';
import { ACCOUNT_TYPE, DRIVE_ARGUMENT, ROOT_FOLDER, SERVICE_ID, TOOL } from './identity.ts';
import { MAX_PAGE_SIZE, MAX_UPLOAD_BYTES, oneDriveTools } from './tools.ts';

/** What a call asks, read once. */
export interface DriveCall {
  readonly tool: string;
  readonly drive: Resource;
  /**
   * The folder the resource is (its item id, read from its ref); `null` for the
   * whole drive. Every item the call names is proven under it before anything leaves.
   */
  readonly scope: string | null;
  /** The folder listed, uploaded into, or created in (the resource's folder, else `root`, by default). */
  readonly folder: string | null;
  /** The file read. */
  readonly file: string | null;
  readonly query: string | null;
  readonly name: string | null;
  readonly content: string | null;
  readonly mimeType: string | null;
  readonly pageSize: number | null;
  readonly pageToken: string | null;
}

const DEFAULT_MIME_TYPE = 'text/plain';
// eslint-disable-next-line no-control-regex -- control characters are what this refuses
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Where the agent finds the drives and folders it may name: its mission, never this plugin. */
const LIST_HINT = "The mission's catalog (/mcp/catalog) lists the drives and folders you can name.";

/** The refusal of a call that names no drive or folder. */
export const DRIVE_MISSING = `${DRIVE_ARGUMENT}: argument missing; name one with ${DRIVE_ARGUMENT}. ${LIST_HINT}`;

/**
 * The resource a call targets, a whole drive or a folder: the one named, among the resources
 * given. A missing one is never deduced, not even the only one, and a refusal names none and
 * counts none: `parts` receives every drive of the account, the mission's and the others
 * (handbook plugin-sdk-6-porting, "What a refusal of parts() says"). The root, the OneDrive account
 * (SDK 6), is no place a call acts in.
 */
export function resolveDrive(
  value: unknown,
  resources: readonly Resource[],
): { readonly drive: Resource } | { readonly denied: string } {
  if (value === undefined) return { denied: DRIVE_MISSING };
  const ref = driveRefFromArgument(value);
  if (ref === null) {
    return {
      denied: `${DRIVE_ARGUMENT}: expected a drive or folder ref (alice~contoso.com, or alice~contoso.com/<folder item id>). ${LIST_HINT}`,
    };
  }
  const drive = resources.find(
    (r) => r.service === SERVICE_ID && r.type !== ACCOUNT_TYPE && r.ref === ref,
  );
  return drive
    ? { drive }
    : {
        denied: `${DRIVE_ARGUMENT}: '${ref}' is not a known drive or folder; name one with ${DRIVE_ARGUMENT}. ${LIST_HINT}`,
      };
}

export function readDriveCall(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): { readonly call: DriveCall } | { readonly denied: string } {
  const declaration = oneDriveTools.find((t) => t.name === tool);
  if (!declaration) return { denied: `unknown tool '${tool}'` };
  const properties = declaration.inputSchema.properties ?? {};
  for (const name of Object.keys(args)) {
    if (!(name in properties)) return { denied: `${name}: not an argument of '${tool}'.` };
  }
  for (const name of declaration.inputSchema.required ?? []) {
    // The drive's own refusal says where to find one (`resolveDrive`).
    if (name === DRIVE_ARGUMENT) continue;
    if (args[name] === undefined) return { denied: `${name}: required by '${tool}'.` };
  }
  const resolved = resolveDrive(args[DRIVE_ARGUMENT], resources);
  if ('denied' in resolved) return resolved;
  const scope = splitRef(resolved.drive.ref).folder;
  if (scope !== null && (itemId(scope) === null || scope === ROOT_FOLDER)) {
    return { denied: `${DRIVE_ARGUMENT}: '${resolved.drive.ref}' names no folder.` };
  }

  const folderArg = tool === TOOL.createFolder ? 'parentId' : 'folderId';
  let folder: string | null = null;
  if (tool === TOOL.listFolder || tool === TOOL.uploadFile || tool === TOOL.createFolder) {
    const raw = args[folderArg];
    folder = raw === undefined ? (scope ?? ROOT_FOLDER) : itemId(raw);
    if (folder === null) return { denied: `${folderArg}: expected a folder item id or 'root'.` };
  }
  let file: string | null = null;
  if (tool === TOOL.readFile) {
    file = itemId(args.fileId);
    if (file === null) return { denied: 'fileId: expected a drive item id.' };
  }
  let query: string | null = null;
  if (tool === TOOL.searchFiles) {
    query = searchText(args.query);
    if (query === null) return { denied: 'query: 1 to 200 characters, no control character.' };
  }
  let name: string | null = null;
  if (tool === TOOL.uploadFile || tool === TOOL.createFolder) {
    name = itemName(args.name);
    if (name === null) {
      return {
        denied:
          'name: 1 to 255 characters, none of " * : < > ? / \\ | % # nor a control character, no space at either end.',
      };
    }
  }
  let content: string | null = null;
  let mimeType: string | null = null;
  if (tool === TOOL.uploadFile) {
    if (typeof args.content !== 'string') return { denied: 'content: expected text.' };
    if (new TextEncoder().encode(args.content).byteLength > MAX_UPLOAD_BYTES) {
      return { denied: `content: larger than ${MAX_UPLOAD_BYTES} bytes.` };
    }
    content = args.content;
    mimeType = args.mimeType === undefined ? DEFAULT_MIME_TYPE : textMimeType(args.mimeType);
    if (mimeType === null) {
      return { denied: 'mimeType: a text type (text/plain, text/markdown, application/json…).' };
    }
  }
  let pageSize: number | null = null;
  if (args.pageSize !== undefined) {
    const n = args.pageSize;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_PAGE_SIZE) {
      return { denied: `pageSize: an integer from 1 to ${MAX_PAGE_SIZE}.` };
    }
    pageSize = n;
  }
  let pageToken: string | null = null;
  if (args.pageToken !== undefined) {
    const t = args.pageToken;
    if (typeof t !== 'string' || t === '' || t.length > 4096 || CONTROL.test(t)) {
      return { denied: 'pageToken: the nextPageToken of the previous page.' };
    }
    pageToken = t;
  }
  return {
    call: {
      tool,
      drive: resolved.drive,
      scope,
      folder,
      file,
      query,
      name,
      content,
      mimeType,
      pageSize,
      pageToken,
    },
  };
}
