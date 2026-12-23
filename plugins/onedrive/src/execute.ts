/**
 * Upstream calls of the `onedrive` service, and resource discovery.
 *
 * Spec     : docs/spec/vaubaan-gateway.md §2.4 — the credential arrives
 *            decrypted in the context, is used for one call, and is never
 *            returned.
 * Handbook : docs/handbook/services/onedrive.md.
 *
 * Rules:
 *   - the call is read by `readDriveCall`, the reader `parts` uses too: what
 *     is sent is built from what it returned, never from `args`;
 *   - JSON answers go through the SDK's `httpJson`; a file's text is read
 *     from its pre-authenticated download address (a OneDrive or SharePoint
 *     host, `downloadUrl`), without the access token, through
 *     `readBoundedText` after `upstreamFailure`;
 *   - a next page is Graph's own `@odata.nextLink`, followed only when it is
 *     the same listing of the same drive;
 *   - a token without `Files.ReadWrite` is refused before any request;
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
  UpstreamAuthError,
  anyJson,
  declining,
  expectCredentialKind,
  httpJson,
  isRecord,
  isSliceIdent,
  isUpstreamHttpError,
  jsonResult,
  queryString,
  readBoundedText,
  upstreamFailure,
  type AccountContext,
  type ExecuteContext,
  type Guard,
  type McpToolResult,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readDriveCall, type DriveCall } from './call.ts';
import { SCOPES_NOT_GRANTED, missingScopes } from './credential.ts';
import {
  FOLDERS_SETTING,
  allowedFolders,
  folderRefOf,
  readFolders,
  sameItem,
  type FolderEntry,
} from './folders.ts';
import {
  accountAddress,
  downloadUrl,
  driveRefOf,
  isTextType,
  odataString,
  pathSegment,
} from './identifiers.ts';
import {
  ACCOUNT_TYPE,
  DRIVE_TYPE,
  GRAPH_API_BASE,
  ROOT_FOLDER,
  SERVICE_ID,
  TOOL,
} from './identity.ts';
import { PARENT_FIELDS, Placer, isPlaced, readingOrMissing, type Placed } from './place.ts';
import { MAX_READ_BYTES } from './tools.ts';

/** The fields of an item Graph answers for a listing or a search. */
export const ITEM_FIELDS = 'id,name,size,lastModifiedDateTime,webUrl,folder,file';
const DEFAULT_PAGE_SIZE = 50;
const DOWNLOAD_URL = '@microsoft.graph.downloadUrl';

/** What a person reads when Graph refuses to read the account at discovery. */
export const PROFILE_REFUSED =
  'Microsoft refused to read this account (User.Read). An administrator of the organisation may have to consent to the app, or its policy blocks it; then refresh the account.';

function tokenOf(ctx: AccountContext): string {
  return expectCredentialKind(SERVICE_ID, ctx.credential, 'oauth2').accessToken;
}

function expectRequiredScopes(ctx: AccountContext): void {
  const { scopes } = expectCredentialKind(SERVICE_ID, ctx.credential, 'oauth2');
  if (missingScopes(scopes).length > 0) throw new CredentialRefusal(SCOPES_NOT_GRANTED, 403);
}

type Body = { readonly json: unknown } | { readonly raw: string; readonly type: string };

/** One Graph request, the access token as a Bearer. */
async function graph<T>(
  ctx: AccountContext,
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  guard: Guard<T>,
  body?: Body,
): Promise<T> {
  const what = `Microsoft Graph ${method} ${new URL(url).pathname}`;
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
    { url, method, headers: { authorization }, what, ...(body ? { body: body.json } : {}) },
    guard,
  );
}

/** A segment of a request path from a value its grammar already accepted. */
export function segment(value: string, what: string): string {
  const s = pathSegment(value);
  if (s === null) throw new ExecutorRefusal(`${what}: not a path segment.`);
  return s;
}

/** The path of an item: the drive's root, or an item by its id. */
function itemPath(id: string): string {
  return id === ROOT_FOLDER ? '/me/drive/root' : `/me/drive/items/${segment(id, 'item id')}`;
}

/**
 * The URL of a listing's page: the first one built here, a next one Graph's
 * `@odata.nextLink` as the agent passed it back — refused unless it is the
 * same path on Graph.
 */
function pageUrl(call: DriveCall, path: string, query: Record<string, string | number>): string {
  const first = `${GRAPH_API_BASE}${path}`;
  if (call.pageToken === null) {
    return `${first}${queryString({ ...query, $top: call.pageSize ?? DEFAULT_PAGE_SIZE })}`;
  }
  let next: URL;
  try {
    next = new URL(call.pageToken);
  } catch {
    throw new ExecutorRefusal('pageToken: the nextPageToken of the previous page, as it is.');
  }
  const expected = new URL(first);
  if (next.origin !== expected.origin || next.pathname !== expected.pathname) {
    throw new ExecutorRefusal('pageToken: not a next page of this listing.');
  }
  return next.toString();
}

/** A listing as the agent reads it: the items, and the token of the next page. */
function page(answer: unknown): unknown {
  if (!isRecord(answer)) return answer;
  const next = answer['@odata.nextLink'];
  return {
    items: Array.isArray(answer.value) ? answer.value : [],
    ...(typeof next === 'string' ? { nextPageToken: next } : {}),
  };
}

interface ItemMeta {
  readonly id: string;
  readonly name: string;
  readonly size?: number;
  readonly webUrl?: string;
  readonly folder?: unknown;
  readonly file?: { readonly mimeType?: string };
  readonly [DOWNLOAD_URL]?: string;
}

const isItemMeta: Guard<ItemMeta> = (x): x is ItemMeta =>
  isRecord(x) &&
  typeof x.id === 'string' &&
  typeof x.name === 'string' &&
  (x.size === undefined || typeof x.size === 'number') &&
  (x.file === undefined || isRecord(x.file));

/** A file's text from its download address: no access token there; bounded. */
async function downloadText(ctx: AccountContext, address: URL): Promise<string> {
  const what = `OneDrive download ${address.hostname}`;
  const res = await ctx.fetch(address.toString(), {
    method: 'GET',
    redirect: 'error',
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  if (!res.ok) throw await upstreamFailure(res, what);
  try {
    return await readBoundedText(res, MAX_READ_BYTES, what);
  } catch (err) {
    if (err instanceof UpstreamAnswerTooLarge) {
      throw new ExecutorRefusal(`The file is larger than ${MAX_READ_BYTES} bytes.`);
    }
    throw err;
  }
}

/** What an agent reads when an item is not under the call's folder: nothing about the item. */
export function outsideFolder(id: string): string {
  return `'${id}' is not under the folder of this call's resource: it is refused.`;
}

/** The path of an item by a path from the top of the drive (`/me/drive/root:/a/b`). */
function pathItemPath(path: readonly string[]): string {
  return `/me/drive/root:/${path.map((s) => segment(s, 'folder path')).join('/')}`;
}

/** Whether an entry of the setting names the folder `id`: by its id, or by a path Graph resolves now. */
async function entryNames(ctx: AccountContext, entry: FolderEntry, id: string): Promise<boolean> {
  if ('id' in entry) return sameItem(entry.id, id);
  try {
    const item = await graph(
      ctx,
      'GET',
      `${GRAPH_API_BASE}${pathItemPath(entry.path)}${queryString({ $select: 'id' })}`,
      isPlaced,
    );
    return sameItem(item.id, id);
  } catch (err) {
    if (isUpstreamHttpError(err) && err.status === 404) return false;
    throw err;
  }
}

/**
 * The prover of a call on a folder's resource, or `null` for the whole drive.
 * The setting is read now: a folder it no longer names, or the whole drive
 * while it names folders, is refused before the call's own request.
 */
async function placerOf(ctx: AccountContext, call: DriveCall): Promise<Placer | null> {
  const allowed = allowedFolders(ctx);
  if (call.scope === null) {
    if (allowed.length > 0) {
      throw new ExecutorRefusal(
        "The account's owner limited it to folders: the whole drive is not reachable; name a folder of the mission.",
      );
    }
    return null;
  }
  const scope = call.scope;
  let named = allowed.some((e) => 'id' in e && sameItem(e.id, scope));
  for (const entry of allowed) {
    if (named) break;
    if ('path' in entry) named = await entryNames(ctx, entry, scope);
  }
  if (!named) {
    throw new ExecutorRefusal(
      `The account's owner no longer allows the folder of '${call.drive.ref}': it is refused.`,
    );
  }
  return new Placer(
    scope,
    readingOrMissing((id) =>
      graph(
        ctx,
        'GET',
        `${GRAPH_API_BASE}${itemPath(id)}${queryString({ $select: PARENT_FIELDS })}`,
        isPlaced,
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

async function run(ctx: ExecuteContext, call: DriveCall): Promise<McpToolResult> {
  const placer = await placerOf(ctx, call);
  switch (call.tool) {
    case TOOL.listFolder: {
      await expectPlaced(placer, call.folder!);
      const url = pageUrl(call, `${itemPath(call.folder!)}/children`, { $select: ITEM_FIELDS });
      return jsonResult(page(await graph(ctx, 'GET', url, anyJson)));
    }
    case TOOL.searchFiles: {
      const q = encodeURIComponent(odataString(call.query!));
      if (placer === null) {
        const url = pageUrl(call, `/me/drive/root/search(q=${q})`, { $select: ITEM_FIELDS });
        return jsonResult(page(await graph(ctx, 'GET', url, anyJson)));
      }
      // On a folder: searched under it, and each result proven, the others dropped
      // without being counted.
      const url = pageUrl(call, `${itemPath(call.scope!)}/search(q=${q})`, {
        $select: `${ITEM_FIELDS},parentReference,remoteItem`,
      });
      const answer = page(await graph(ctx, 'GET', url, anyJson));
      if (!isRecord(answer) || !Array.isArray(answer.items) || !answer.items.every(isPlaced)) {
        throw new UpstreamProtocolError(
          `${SERVICE_ID}: Microsoft Graph answered a search of no items`,
        );
      }
      const items: Placed[] = [];
      for (const item of answer.items) {
        placer.know(item);
        if (await placer.holds(item.id)) items.push(item);
      }
      return jsonResult({ ...answer, items });
    }
    case TOOL.readFile: {
      const meta = await graph(ctx, 'GET', `${GRAPH_API_BASE}${itemPath(call.file!)}`, isItemMeta);
      if (placer !== null) {
        if (!isPlaced(meta) || !sameItem(meta.id, call.file!)) {
          throw new ExecutorRefusal(outsideFolder(call.file!));
        }
        placer.know(meta);
        await expectPlaced(placer, meta.id);
      }
      if (meta.folder !== undefined) {
        throw new ExecutorRefusal(`'${meta.name}' is a folder: list it with ${TOOL.listFolder}.`);
      }
      const mimeType = meta.file?.mimeType ?? 'application/octet-stream';
      if (!isTextType(mimeType)) {
        throw new ExecutorRefusal(
          `'${meta.name}' (${mimeType}) is not text: only text files (txt, md, csv, json, xml, html…) are read.`,
        );
      }
      if (meta.size !== undefined && meta.size > MAX_READ_BYTES) {
        throw new ExecutorRefusal(`The file is larger than ${MAX_READ_BYTES} bytes.`);
      }
      const address = downloadUrl(meta[DOWNLOAD_URL]);
      if (address === null) {
        throw new UpstreamProtocolError(
          `${SERVICE_ID}: Microsoft Graph gave no download address on a OneDrive host`,
        );
      }
      const content = await downloadText(ctx, address);
      return jsonResult({
        id: meta.id,
        name: meta.name,
        mimeType,
        ...(meta.webUrl !== undefined ? { webUrl: meta.webUrl } : {}),
        content,
      });
    }
    case TOOL.uploadFile: {
      await expectPlaced(placer, call.folder!);
      const name = segment(call.name!, 'name');
      const target =
        call.folder === ROOT_FOLDER
          ? `/me/drive/root:/${name}:/content`
          : `${itemPath(call.folder!)}:/${name}:/content`;
      const url = `${GRAPH_API_BASE}${target}${queryString({ '@microsoft.graph.conflictBehavior': 'rename' })}`;
      return jsonResult(
        await graph(ctx, 'PUT', url, anyJson, {
          raw: call.content!,
          type: `${call.mimeType!}; charset=utf-8`,
        }),
      );
    }
    case TOOL.createFolder: {
      await expectPlaced(placer, call.folder!);
      const url = `${GRAPH_API_BASE}${itemPath(call.folder!)}/children`;
      return jsonResult(
        await graph(ctx, 'POST', url, anyJson, {
          json: { name: call.name, folder: {}, '@microsoft.graph.conflictBehavior': 'rename' },
        }),
      );
    }
    default:
      throw new ExecutorRefusal(`unknown tool '${call.tool}'`);
  }
}

export function executeOneDrive(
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

interface Me {
  readonly displayName?: string | null;
  readonly mail?: string | null;
  readonly userPrincipalName?: string | null;
}

const optionalText = (x: unknown): boolean =>
  x === undefined || x === null || typeof x === 'string';
const isMe: Guard<Me> = (x): x is Me =>
  isRecord(x) &&
  optionalText(x.displayName) &&
  optionalText(x.mail) &&
  optionalText(x.userPrincipalName);

// eslint-disable-next-line no-control-regex -- control characters are what this removes
const CONTROL = /[\u0000-\u001f\u007f]/g;

/** What a person reads when Microsoft names the account by no address. */
/** What a person reads when the account's address cannot name a drive in a ref. */
export const ADDRESS_OUTSIDE_GRAMMAR =
  "This account's address holds a character a drive's name cannot carry (only letters, digits, '.', '_' and '-' before the @): its drive cannot be named.";

export const NO_ADDRESS =
  'Microsoft names this account by no e-mail address (neither mail nor userPrincipalName is one): its drive cannot be named.';

interface FolderMeta extends Placed {
  readonly name: string;
  readonly folder?: unknown;
  readonly parentReference?: { readonly id?: string; readonly path?: string };
}

const isFolderMeta: Guard<FolderMeta> = (x): x is FolderMeta => {
  if (!isRecord(x) || !isPlaced(x) || typeof x.name !== 'string') return false;
  const parent: unknown = x.parentReference;
  const path = isRecord(parent) ? parent.path : undefined;
  return path === undefined || typeof path === 'string';
};

/** What the owner reads when an entry of the setting names no folder the account opens. */
function folderRefused(entry: string, why: string): CredentialRefusal {
  return new CredentialRefusal(
    `Folders: '${entry}' ${why}. Fix the account's Folders setting.`,
    403,
  );
}

const clean = (text: string): string => text.replace(CONTROL, '').trim();

/** The names of the folders above an item, from Graph's `parentReference.path` (`/drive/root:/a/b`). */
function namesAbove(path: string | undefined): readonly string[] {
  const at = path?.indexOf('root:') ?? -1;
  if (path === undefined || at === -1) return [];
  return path
    .slice(at + 'root:'.length)
    .split('/')
    .filter((s) => s !== '')
    .map((s) => {
      try {
        return clean(decodeURIComponent(s));
      } catch {
        return clean(s);
      }
    });
}

/** A folder of the setting as a resource, named by its path ("OneDrive / Clients / Acme"). */
async function folderResource(
  ctx: AccountContext,
  driveRef: string,
  address: string,
  entry: FolderEntry,
): Promise<Resource> {
  const shown = 'id' in entry ? entry.id : entry.entry;
  const target = 'id' in entry ? itemPath(entry.id) : pathItemPath(entry.path);
  let meta: FolderMeta;
  try {
    meta = await graph(
      ctx,
      'GET',
      `${GRAPH_API_BASE}${target}${queryString({ $select: 'id,name,folder,parentReference,remoteItem' })}`,
      isFolderMeta,
    );
  } catch (err) {
    if (isUpstreamHttpError(err) && err.status === 404) {
      throw folderRefused(shown, 'is no folder of this OneDrive');
    }
    throw err;
  }
  if (meta.remoteItem !== undefined) {
    throw folderRefused(
      shown,
      'lives in another drive (shared with you): only folders of your own OneDrive',
    );
  }
  if (meta.folder === undefined) throw folderRefused(shown, 'is not a folder');
  const names = ['OneDrive', ...namesAbove(meta.parentReference?.path), clean(meta.name)];
  return {
    service: SERVICE_ID,
    ref: folderRefOf(driveRef, meta.id),
    displayName: `${names.join(' / ')} (${address})`,
    metadata: { account_email: address, folder_id: meta.id },
    // SDK 6: a drive or folder, under the Microsoft account (the root, named by its address).
    type: DRIVE_TYPE,
    parent: address,
  };
}

/**
 * The account's resources: the root, the Microsoft account; then its OneDrive, named by the
 * account's address; or, while the Folders setting names some, one resource per folder and no
 * drive.
 */
export async function discoverOneDriveResources(ctx: AccountContext): Promise<readonly Resource[]> {
  expectRequiredScopes(ctx);
  let me: Me;
  try {
    me = await graph(
      ctx,
      'GET',
      `${GRAPH_API_BASE}/me${queryString({ $select: 'displayName,mail,userPrincipalName' })}`,
      isMe,
    );
  } catch (err) {
    if (err instanceof UpstreamAuthError && err.upstreamStatus === 403) {
      throw new CredentialRefusal(PROFILE_REFUSED, 403);
    }
    throw err;
  }
  const address = accountAddress(me.mail) ?? accountAddress(me.userPrincipalName);
  if (address === null) throw new CredentialRefusal(NO_ADDRESS, 403);
  const driveRef = driveRefOf(address);
  // Every ref discovered fits the ref grammar: one that did not would name no drive (`call.ts`).
  if (!isSliceIdent(driveRef)) throw new CredentialRefusal(ADDRESS_OUTSIDE_GRAMMAR, 403);
  const name = me.displayName ? clean(me.displayName) : '';
  // SDK 6: the root, the Microsoft account itself, named by its address; no call acts on it.
  const root: Resource = {
    service: SERVICE_ID,
    ref: address,
    displayName: name === '' ? address : `${name} <${address}>`,
    type: ACCOUNT_TYPE,
  };
  const folders = readFolders(accountSettingOf(ctx, FOLDERS_SETTING));
  if (folders.invalid.length > 0) {
    throw folderRefused(
      folders.invalid[0]!,
      "is neither a OneDrive folder's address nor an item id",
    );
  }
  if (folders.folders.length > 0) {
    const resources: Resource[] = [root];
    for (const entry of folders.folders) {
      const resource = await folderResource(ctx, driveRef, address, entry);
      if (!resources.some((r) => r.ref === resource.ref)) resources.push(resource);
    }
    return resources;
  }
  return [
    root,
    {
      service: SERVICE_ID,
      ref: driveRef,
      displayName: name === '' ? address : `${name} <${address}>`,
      metadata: { account_email: address },
      type: DRIVE_TYPE,
      parent: address,
    },
  ];
}
