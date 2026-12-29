/**
 * The calls of the `s3` service, and the discovery of its buckets.
 *
 * Spec : docs/spec/vaubaan-gateway-02-domain.md §2.4 — the credential arrives decrypted in the
 *        context, signs the request, and is never returned to the executor.
 * ADR  : docs/decisions/an-s3-bucket-hands-the-agent-read-links-only.md.
 *
 * Every call is read again by `readS3Call` (`call.ts`), the reader the split used, so it runs
 * on the bucket and the key the part named, or not at all. Requests are built field by field.
 */

import {
  CredentialRefusal,
  UpstreamProtocolError,
  accountSettingOf,
  jsonResult,
  refusalResult,
  type AccountContext,
  type ExecuteContext,
  type McpToolResult,
  type ObjectUpload,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { bucketName, DEFAULT_CONTENT_TYPE, objectKey, readS3Call } from './call.ts';
import { BUCKETS_SETTING, SERVICE_ID, TOOL } from './identity.ts';
import { ACCOUNT_TYPE, BUCKET_TYPE } from './resource-types.ts';
import {
  errorCode,
  expectOk,
  readLink,
  s3Account,
  s3Send,
  xmlBlocks,
  xmlValue,
  type S3Account,
  type S3Request,
} from './s3.ts';

export async function executeS3(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  const call = readS3Call(tool, args, ctx.resources);
  if ('denied' in call) return refusalResult(call.denied);
  const account = s3Account(ctx.credential);
  const send = async (request: S3Request) => expectOk(await s3Send(ctx, account, request), request);

  switch (call.tool) {
    case TOOL.listObjects: {
      const query: [string, string][] = [
        ['list-type', '2'],
        ['max-keys', String(call.maxKeys)],
      ];
      if (call.prefix !== null) query.push(['prefix', call.prefix]);
      if (call.continuation !== null) query.push(['continuation-token', call.continuation]);
      const answer = await send({ method: 'GET', bucket: call.bucket, query });
      return jsonResult(listing(answer.text));
    }
    case TOOL.putObject: {
      const body = new Uint8Array(Buffer.from(call.bytes, 'base64'));
      const answer = await send({
        method: 'PUT',
        bucket: call.bucket,
        key: call.key,
        body,
        contentType: call.contentType,
      });
      return jsonResult({
        bucket: call.bucket,
        key: call.key,
        size: body.byteLength,
        etag: answer.headers.get('etag'),
      });
    }
    case TOOL.presignGet: {
      // The object must exist: a link to nothing is a link the recipient fails on.
      await send({ method: 'HEAD', bucket: call.bucket, key: call.key });
      const now = new Date();
      return jsonResult({
        bucket: call.bucket,
        key: call.key,
        url: readLink(account, call.bucket, call.key, call.expiresIn, now),
        expires_at: new Date(now.getTime() + call.expiresIn * 1000).toISOString(),
      });
    }
    case TOOL.deleteObject:
      await send({ method: 'DELETE', bucket: call.bucket, key: call.key });
      return jsonResult({ bucket: call.bucket, deleted: call.key });
    case TOOL.createUploadLink: {
      // Given by a gateway of SDK 6.2.0 or later, to this tool only.
      if (!ctx.openUploadLink) return refusalResult(NO_UPLOAD_LINK);
      const link = await ctx.openUploadLink({
        resource: call.bucket,
        target: { bucket: call.bucket, key: call.key, content_type: call.contentType },
        size: call.size,
      });
      return jsonResult({
        bucket: call.bucket,
        key: call.key,
        size: link.size,
        expires_at: link.expiresAt,
        command: `curl --fail-with-body -sS -T <file> '${link.url}'`,
        how: `Replace <file> with the path of the file, exactly ${link.size} bytes, and run the command once before ${link.expiresAt}: it prints the object, its size and its ETag. The link takes one upload; ask a new one if it fails.`,
      });
    }
    default:
      return refusalResult(`unknown tool '${tool}'`);
  }
}

/** What the link tool answers on a gateway that has no upload link door. */
export const NO_UPLOAD_LINK =
  'This gateway does not offer upload links yet (it needs plugin SDK 6.2.0): put a file of up to about 3 MiB with s3__put_object.';

/**
 * One upload up the gateway's link (`objectUpload.put`): the body streamed to `PutObject`,
 * signed `UNSIGNED-PAYLOAD`, with the target the link tool named. The gateway checked the size.
 */
export async function putS3Upload(
  ctx: AccountContext,
  upload: ObjectUpload,
): Promise<Readonly<Record<string, unknown>>> {
  const bucket = bucketName(upload.target.bucket);
  const key = objectKey(upload.target.key);
  const contentType = upload.target.content_type ?? DEFAULT_CONTENT_TYPE;
  if (bucket === null || key === null) {
    throw new UpstreamProtocolError(`${SERVICE_ID}: an upload link names no valid object`);
  }
  const request: S3Request = {
    method: 'PUT',
    bucket,
    key,
    stream: { body: upload.body, size: upload.size },
    contentType,
  };
  const answer = expectOk(await s3Send(ctx, s3Account(ctx.credential), request), request);
  return { bucket, key, size: upload.size, etag: answer.headers.get('etag') };
}

/** A `ListObjectsV2` page as the agent reads it. */
function listing(xml: string): {
  objects: { key: string; size: number | null; last_modified: string | null }[];
  next_continuation_token: string | null;
} {
  const objects = xmlBlocks(xml, 'Contents').map((block) => {
    const key = xmlValue(block, 'Key');
    if (key === null) throw new UpstreamProtocolError(`${SERVICE_ID}: an object without a key`);
    const size = Number(xmlValue(block, 'Size'));
    return {
      key,
      size: Number.isFinite(size) ? size : null,
      last_modified: xmlValue(block, 'LastModified'),
    };
  });
  const truncated = xmlValue(xml, 'IsTruncated') === 'true';
  return {
    objects,
    next_continuation_token: truncated ? xmlValue(xml, 'NextContinuationToken') : null,
  };
}

/** The bucket names of the account's setting, or `null` when it is empty. */
export function settingBuckets(ctx: Pick<AccountContext, 'settings'>): string[] | null {
  const raw = accountSettingOf(ctx, BUCKETS_SETTING);
  if (raw === undefined || raw.trim() === '') return null;
  const names = raw.split(/[\s,]+/).filter((n) => n !== '');
  const bad = names.find((n) => bucketName(n) === null);
  if (bad !== undefined) {
    throw new CredentialRefusal(`${SERVICE_ID}: '${bad.slice(0, 63)}' is not a bucket name.`);
  }
  return [...new Set(names)];
}

/** What the key reaches: the buckets it lists, the ones the setting names, or none it may list. */
type Reach =
  | { readonly kind: 'buckets'; readonly names: readonly string[] }
  | { readonly kind: 'may-not-list' };

async function reach(ctx: AccountContext, account: S3Account): Promise<Reach> {
  const named = settingBuckets(ctx);
  if (named !== null) {
    for (const bucket of named) {
      const request: S3Request = { method: 'HEAD', bucket };
      const answer = await s3Send(ctx, account, request);
      if (answer.status === 404) {
        throw new CredentialRefusal(`${SERVICE_ID}: no bucket '${bucket}' at this endpoint.`);
      }
      expectOk(answer, request);
    }
    return { kind: 'buckets', names: named };
  }
  const request: S3Request = { method: 'GET' };
  const answer = await s3Send(ctx, account, request);
  // A key limited to some buckets is authenticated, yet may not list them (R2 "Object Read &
  // Write" scoped to buckets): the setting names them.
  if (answer.status === 403 && errorCode(answer.text) === 'AccessDenied') {
    return { kind: 'may-not-list' };
  }
  expectOk(answer, request);
  const names = xmlBlocks(answer.text, 'Bucket')
    .map((block) => xmlValue(block, 'Name'))
    .filter((n): n is string => n !== null && bucketName(n) !== null);
  return { kind: 'buckets', names };
}

/** The account's buckets: the root, then each bucket under it. */
export async function discoverS3Resources(ctx: AccountContext): Promise<readonly Resource[]> {
  const account = s3Account(ctx.credential);
  const found = await reach(ctx, account);
  const root: Resource = {
    service: SERVICE_ID,
    ref: account.host,
    displayName: account.host,
    type: ACCOUNT_TYPE,
  };
  if (found.kind === 'may-not-list') {
    ctx.logger?.warn(
      `${SERVICE_ID}: the key may not list its buckets; name them in the account's setting.`,
    );
    return [root];
  }
  return [
    root,
    ...found.names.map((name) => ({
      service: SERVICE_ID,
      ref: name,
      displayName: name,
      type: BUCKET_TYPE,
      parent: account.host,
    })),
  ];
}

/** The check at paste: the key signs a request the endpoint accepts. */
export async function verifyS3Key(
  ctx: AccountContext,
): Promise<{ account: string | null; expiresAt: null }> {
  const account = s3Account(ctx.credential);
  const found = await reach(ctx, account);
  const what =
    found.kind === 'may-not-list'
      ? `${account.host} (buckets to name in the account's setting)`
      : `${account.host}, ${found.names.length} bucket${found.names.length === 1 ? '' : 's'}`;
  return { account: what, expiresAt: null };
}
