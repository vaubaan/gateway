/**
 * Upstream calls of the `google-drive` service, and resource discovery.
 *
 * Spec     : docs/spec/vaubaan-gateway.md §2.4 — the credential arrives
 *            decrypted in the context, is used for one call, and is never
 *            returned.
 * Handbook : docs/handbook/services/google-drive.md.
 *
 * Rules:
 *   - the call is read by `readDriveCall`, the reader `parts` uses too: what
 *     is sent is built from what it returned, never from `args`;
 *   - JSON answers go through the SDK's `httpJson`; a file read as text goes
 *     through `readBoundedText` after `upstreamFailure` for a failed status,
 *     so the bound and the 401 / 403 rule are the transport's;
 *   - a token Google issued without the `drive` scope is refused before any
 *     request;
 *   - on a folder's resource, every item the call names is proven under the
 *     folder (`place.ts`) before anything is sent or returned, and a folder the
 *     account's setting no longer names is refused (ADR
 *     drive-folder-is-a-resource-proven-by-its-parents).
 */

import {
  accountSettingOf,
  CredentialRefusal,
  ExecutorRefusal,
  UpstreamAnswerTooLarge,
  UpstreamProtocolError,
  anyJson,
  declining,
  expectCredentialKind,
  httpJson,
  isRecord,
  isUpstreamHttpError,
  jsonResult,
  queryString,
  readBoundedText,
  upstreamFailure,
  type AccountContext,
  type ExecuteContext,
  type Guard,
  type McpToolResult,
  type RawRequestBody,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readDriveCall, type DriveCall } from './call.ts';
import { SCOPES_NOT_GRANTED, missingScopes } from './credential.ts';
import { FOLDERS_SETTING, allowedFolders, folderRefOf, readFolders } from './folders.ts';
import { accountAddress, driveRefOf, isTextType, pathSegment } from './identifiers.ts';
import {
  ACCOUNT_TYPE,
  DRIVE_API_BASE,
  DRIVE_TYPE,
  DRIVE_UPLOAD_BASE,
  EXPORT_AS,
  FOLDER_MIME_TYPE,
  SERVICE_ID,
  TOOL,
} from './identity.ts';
import { MAX_FOLDER_DEPTH, Placer, isParents, readingOrMissing, type Parents } from './place.ts';
import { MAX_READ_BYTES } from './tools.ts';

/** The fields of a file Drive answers for a listing, a search or a read. */
export const FILE_FIELDS = 'id,name,mimeType,size,modifiedTime,webViewLink';
const LIST_FIELDS = `nextPageToken,files(${FILE_FIELDS})`;
const DEFAULT_PAGE_SIZE = 50;

/** Shared drives are listed with My Drive: the account sees what it can open. */
const ALL_DRIVES = { supportsAllDrives: true, includeItemsFromAllDrives: true } as const;

type Query = Readonly<Record<string, string | number | boolean | undefined>>;

function tokenOf(ctx: AccountContext): string {
  return expectCredentialKind(SERVICE_ID, ctx.credential, 'oauth2').accessToken;
}

function expectRequiredScopes(ctx: AccountContext): void {
  const { scopes } = expectCredentialKind(SERVICE_ID, ctx.credential, 'oauth2');
  if (missingScopes(scopes).length > 0) throw new CredentialRefusal(SCOPES_NOT_GRANTED, 403);
}

/** One JSON request to Drive. */
async function drive<T>(
  ctx: AccountContext,
  method: 'GET' | 'POST',
  url: string,
  guard: Guard<T>,
  body?: { readonly json: unknown } | { readonly raw: RawRequestBody; readonly type: string },
): Promise<T> {
  const what = `Google Drive ${method} ${new URL(url).pathname}`;
  const authorization = `Bearer ${tokenOf(ctx)}`;
  if (body && 'raw' in body) {
    return httpJson(
      ctx,
      {
        url,
        method,
        headers: { authorization, 'content-type': body.type },
        what,
        rawBody: body.raw,
      },
      guard,
    );
  }
  return httpJson(
    ctx,
    {
      url,
      method,
      headers: { authorization },
      what,
      ...(body ? { body: body.json } : {}),
    },
    guard,
  );
}

/** A file's bytes read as text, bounded: a failed status is the transport's failure. */
async function driveText(ctx: AccountContext, url: string): Promise<string> {
  const what = `Google Drive GET ${new URL(url).pathname}`;
  const res = await ctx.fetch(url, {
    method: 'GET',
    redirect: 'error',
    headers: { authorization: `Bearer ${tokenOf(ctx)}` },
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  if (!res.ok) throw await upstreamFailure(res, what);
  try {
    return await readBoundedText(res, MAX_READ_BYTES, what);
  } catch (err) {
    if (err instanceof UpstreamAnswerTooLarge) {
      throw new ExecutorRefusal(`The file is larger than ${MAX_READ_BYTES} bytes as text.`);
    }
    throw err;
  }
}

/** The request URL of a file, its id a path segment its grammar already accepted. */
export function fileUrl(id: string, suffix = ''): string {
  const segment = pathSegment(id);
  if (segment === null) throw new ExecutorRefusal('fileId: not a path segment.');
  return `${DRIVE_API_BASE}/files/${segment}${suffix}`;
}

/** Drive's query literal: the text between single quotes, `\` and `'` escaped. */
export function queryLiteral(value: string): string {
  return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}

interface FileMeta extends Parents {
  readonly name: string;
  readonly mimeType: string;
  readonly size?: string;
}

const isFileMeta: Guard<FileMeta> = (x): x is FileMeta =>
  isParents(x) &&
  isRecord(x) &&
  typeof x.name === 'string' &&
  typeof x.mimeType === 'string' &&
  (x.size === undefined || typeof x.size === 'string');

/** A page of `files.list`, as far as the proof reads it. */
interface FilePage {
  readonly files: readonly Parents[];
  readonly nextPageToken?: string;
}

const isFilePage: Guard<FilePage> = (x): x is FilePage =>
  isRecord(x) &&
  Array.isArray(x.files) &&
  x.files.every(isParents) &&
  (x.nextPageToken === undefined || typeof x.nextPageToken === 'string');

/** What an agent reads when an item is not under the call's folder: nothing about the item. */
export function outsideFolder(id: string): string {
  return `'${id}' is not under the folder of this call's resource: it is refused.`;
}

/**
 * The prover of a call on a folder's resource, or `null` for the whole drive.
 * The setting is read now: a folder it no longer names, or the whole drive
 * while it names folders, is refused before any request.
 */
function placerOf(ctx: AccountContext, call: DriveCall): Placer | null {
  const allowed = allowedFolders(ctx);
  if (call.scope === null) {
    if (allowed.length > 0) {
      const refs = allowed.map((f) => folderRefOf(call.drive.ref, f)).join(', ');
      throw new ExecutorRefusal(
        `The account's owner limited it to folders (${refs}): the whole drive is not reachable.`,
      );
    }
    return null;
  }
  if (!allowed.includes(call.scope)) {
    throw new ExecutorRefusal(
      `The account's owner no longer allows the folder of '${call.drive.ref}': it is refused.`,
    );
  }
  return new Placer(
    call.scope,
    readingOrMissing((id) =>
      drive(
        ctx,
        'GET',
        fileUrl(id, queryString({ fields: 'id,parents', supportsAllDrives: true })),
        isParents,
      ),
    ),
  );
}

/** Refuses the call unless `id` is the folder of its resource or under it. */
async function expectPlaced(placer: Placer | null, id: string): Promise<void> {
  if (placer !== null && !(await placer.holds(id))) {
    throw new ExecutorRefusal(outsideFolder(id));
  }
}

function pageQuery(call: DriveCall): Query {
  return {
    fields: LIST_FIELDS,
    pageSize: call.pageSize ?? DEFAULT_PAGE_SIZE,
    pageToken: call.pageToken ?? undefined,
    ...ALL_DRIVES,
  };
}

/** A multipart/related body: the file's metadata, then its text. */
export function multipartBody(
  metadata: unknown,
  content: string,
  mimeType: string,
): { readonly body: string; readonly boundary: string } {
  let boundary = `vaubaan-${globalThis.crypto.randomUUID()}`;
  while (content.includes(boundary)) boundary = `vaubaan-${globalThis.crypto.randomUUID()}`;
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    `Content-Type: ${mimeType}; charset=UTF-8`,
    '',
    content,
    `--${boundary}--`,
    '',
  ].join('\r\n');
  return { body, boundary };
}

async function run(ctx: ExecuteContext, call: DriveCall): Promise<McpToolResult> {
  const placer = placerOf(ctx, call);
  switch (call.tool) {
    case TOOL.listFolder: {
      await expectPlaced(placer, call.folder!);
      const q = `${queryLiteral(call.folder!)} in parents and trashed = false`;
      const url = `${DRIVE_API_BASE}/files${queryString({ q, orderBy: 'folder,name', ...pageQuery(call) })}`;
      return jsonResult(await drive(ctx, 'GET', url, anyJson));
    }
    case TOOL.searchFiles: {
      const text = queryLiteral(call.query!);
      const q = `(name contains ${text} or fullText contains ${text}) and trashed = false`;
      if (placer === null) {
        const url = `${DRIVE_API_BASE}/files${queryString({ q, ...pageQuery(call) })}`;
        return jsonResult(await drive(ctx, 'GET', url, anyJson));
      }
      // On a folder: each result proven, the others dropped without being counted.
      const url = `${DRIVE_API_BASE}/files${queryString({
        q,
        ...pageQuery(call),
        fields: `nextPageToken,files(${FILE_FIELDS},parents)`,
      })}`;
      const page = await drive(ctx, 'GET', url, isFilePage);
      const files: Parents[] = [];
      for (const file of page.files) {
        placer.know(file);
        if (await placer.holds(file.id)) files.push(file);
      }
      return jsonResult({ ...page, files });
    }
    case TOOL.readFile: {
      const meta = await drive(
        ctx,
        'GET',
        `${fileUrl(call.file!)}${queryString({ fields: `${FILE_FIELDS},parents`, supportsAllDrives: true })}`,
        isFileMeta,
      );
      if (placer !== null) {
        if (meta.id !== call.file) throw new ExecutorRefusal(outsideFolder(call.file!));
        placer.know(meta);
        await expectPlaced(placer, meta.id);
      }
      if (meta.mimeType === FOLDER_MIME_TYPE) {
        throw new ExecutorRefusal(`'${meta.name}' is a folder: list it with ${TOOL.listFolder}.`);
      }
      const exportAs = EXPORT_AS[meta.mimeType];
      let content: string;
      if (exportAs !== undefined) {
        content = await driveText(
          ctx,
          fileUrl(meta.id, `/export${queryString({ mimeType: exportAs })}`),
        );
      } else if (isTextType(meta.mimeType)) {
        if (meta.size !== undefined && Number(meta.size) > MAX_READ_BYTES) {
          throw new ExecutorRefusal(`The file is larger than ${MAX_READ_BYTES} bytes.`);
        }
        content = await driveText(
          ctx,
          fileUrl(meta.id, queryString({ alt: 'media', supportsAllDrives: true })),
        );
      } else {
        throw new ExecutorRefusal(
          `'${meta.name}' (${meta.mimeType}) is not text: only Google Docs, Sheets, Slides and text files are read.`,
        );
      }
      const { parents: _parents, ...described } = meta;
      return jsonResult({ ...described, ...(exportAs ? { exportedAs: exportAs } : {}), content });
    }
    case TOOL.uploadFile: {
      await expectPlaced(placer, call.folder!);
      const { body, boundary } = multipartBody(
        { name: call.name, mimeType: call.mimeType, parents: [call.folder] },
        call.content!,
        call.mimeType!,
      );
      const url = `${DRIVE_UPLOAD_BASE}/files${queryString({
        uploadType: 'multipart',
        fields: `${FILE_FIELDS},parents`,
        supportsAllDrives: true,
      })}`;
      return jsonResult(
        await drive(ctx, 'POST', url, anyJson, {
          raw: body,
          type: `multipart/related; boundary=${boundary}`,
        }),
      );
    }
    case TOOL.createFolder: {
      await expectPlaced(placer, call.folder!);
      const url = `${DRIVE_API_BASE}/files${queryString({
        fields: `${FILE_FIELDS},parents`,
        supportsAllDrives: true,
      })}`;
      return jsonResult(
        await drive(ctx, 'POST', url, anyJson, {
          json: { name: call.name, mimeType: FOLDER_MIME_TYPE, parents: [call.folder] },
        }),
      );
    }
    default:
      throw new ExecutorRefusal(`unknown tool '${call.tool}'`);
  }
}

export function executeGoogleDrive(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  return declining(async () => {
    const read = readDriveCall(tool, args, ctx.resources);
    if ('denied' in read) throw new ExecutorRefusal(read.denied);
    expectRequiredScopes(ctx);
    return run(ctx, read.call);
  });
}

interface About {
  readonly user: { readonly emailAddress: string; readonly displayName?: string };
}

const isAbout: Guard<About> = (x): x is About =>
  isRecord(x) &&
  isRecord(x.user) &&
  typeof x.user.emailAddress === 'string' &&
  (x.user.displayName === undefined || typeof x.user.displayName === 'string');

// eslint-disable-next-line no-control-regex -- control characters are what this removes
const CONTROL = /[\u0000-\u001f\u007f]/g;

const clean = (text: string): string => text.replace(CONTROL, '').trim();

interface FolderMeta extends Parents {
  readonly name: string;
  readonly mimeType: string;
  readonly driveId?: string;
}

const isFolderMeta: Guard<FolderMeta> = (x): x is FolderMeta =>
  isParents(x) &&
  isRecord(x) &&
  typeof x.name === 'string' &&
  typeof x.mimeType === 'string' &&
  (x.driveId === undefined || typeof x.driveId === 'string');

const isNamed: Guard<{ readonly name: string }> = (x): x is { readonly name: string } =>
  isRecord(x) && typeof x.name === 'string';

/** What the owner reads when an entry of the setting names no folder the account opens. */
function folderRefused(entry: string, why: string): CredentialRefusal {
  return new CredentialRefusal(
    `Folders: '${entry}' ${why}. Fix the account's Folders setting.`,
    403,
  );
}

/**
 * A folder of the setting as a resource, named by its path from the highest
 * parent the account can open ("My Drive / Clients / Acme"; a shared drive by
 * its name).
 */
async function folderResource(
  ctx: AccountContext,
  driveRef: string,
  address: string,
  folder: string,
): Promise<Resource> {
  const get = async (id: string): Promise<FolderMeta | null> => {
    try {
      return await drive(
        ctx,
        'GET',
        fileUrl(
          id,
          queryString({ fields: 'id,name,mimeType,parents,driveId', supportsAllDrives: true }),
        ),
        isFolderMeta,
      );
    } catch (err) {
      if (isUpstreamHttpError(err) && err.status === 404) return null;
      throw err;
    }
  };
  const meta = await get(folder);
  if (meta === null || meta.id !== folder) {
    throw folderRefused(folder, 'is no folder this account can open');
  }
  if (meta.mimeType !== FOLDER_MIME_TYPE) {
    throw folderRefused(folder, "is not a folder (a shortcut? paste the folder's own link)");
  }
  const names = [clean(meta.name)];
  let top = meta;
  for (let depth = 0; depth < MAX_FOLDER_DEPTH && top.parents?.length === 1; depth += 1) {
    const parent = await get(top.parents[0]!);
    if (parent === null) break;
    names.unshift(clean(parent.name));
    top = parent;
  }
  const driveSegment = top.driveId === top.id ? pathSegment(top.id) : null;
  if (driveSegment !== null) {
    const shared = await drive(
      ctx,
      'GET',
      `${DRIVE_API_BASE}/drives/${driveSegment}${queryString({ fields: 'name' })}`,
      isNamed,
    );
    names[0] = clean(shared.name);
  }
  return {
    service: SERVICE_ID,
    ref: folderRefOf(driveRef, folder),
    displayName: `${names.join(' / ')} (${address})`,
    // SDK 6: a drive or folder, under the Google account (the root, named by its address).
    type: DRIVE_TYPE,
    parent: address,
    metadata: { account_email: address, folder_id: folder },
  };
}

/**
 * The account's resources: the root, the Google account; then its drive, named by the
 * account's address; or, while the Folders setting names some, one resource per folder and no
 * drive.
 */
export async function discoverGoogleDriveResources(
  ctx: AccountContext,
): Promise<readonly Resource[]> {
  expectRequiredScopes(ctx);
  const about = await drive(
    ctx,
    'GET',
    `${DRIVE_API_BASE}/about${queryString({ fields: 'user(displayName,emailAddress)' })}`,
    isAbout,
  );
  const address = accountAddress(about.user.emailAddress);
  if (address === null) {
    throw new UpstreamProtocolError(`${SERVICE_ID}: Google names the account by no address`);
  }
  const driveRef = driveRefOf(address);
  const name = about.user.displayName ? clean(about.user.displayName) : '';
  // SDK 6: the root, the Google account itself, named by its address; no call acts on it.
  const root: Resource = {
    service: SERVICE_ID,
    ref: address,
    displayName: name === '' ? address : `${name} <${address}>`,
    type: ACCOUNT_TYPE,
  };
  const folders = readFolders(accountSettingOf(ctx, FOLDERS_SETTING));
  if (folders.invalid.length > 0) {
    throw folderRefused(folders.invalid[0]!, 'is neither a Drive folder link nor a folder id');
  }
  if (folders.ids.length > 0) {
    const resources: Resource[] = [root];
    for (const folder of folders.ids) {
      resources.push(await folderResource(ctx, driveRef, address, folder));
    }
    return resources;
  }
  return [
    root,
    {
      service: SERVICE_ID,
      ref: driveRef,
      displayName: name === '' ? address : `${name} <${address}>`,
      type: DRIVE_TYPE,
      parent: address,
      metadata: { account_email: address },
    },
  ];
}
