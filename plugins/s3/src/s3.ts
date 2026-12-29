/**
 * The S3 REST API over `ctx.fetch`, signed with SigV4 (`sigv4.ts`): the account read from the
 * credential, one signed request, its failure typed, and the few XML answers the plugin reads.
 *
 * Spec : docs/spec/vaubaan-gateway-02-domain.md §2.4 — the secret is used to sign one request
 *        and never leaves this module; a presigned link carries the access key id only.
 *
 * Every request goes to the endpoint the person typed, path-style (`<endpoint>/<bucket>/<key>`);
 * an endpoint may carry a base path (Supabase `/storage/v1/s3`, MinIO behind a proxy), which
 * prefixes every path, signed and presigned alike,
 * through the host's `fetch`, which refuses private addresses unless the operator lists them
 * (ADR plugins-reach-the-public-internet-only). Answers are read bounded (`readBoundedText`).
 */

import {
  CredentialRefusal,
  UpstreamAuthError,
  UpstreamHttpError,
  expectCredentialKind,
  readBoundedText,
  type AccountContext,
  type CredentialSecret,
} from '@vaubaan/plugin-sdk';

import { FIELD, SERVICE_ID, SIGV4_SERVICE } from './identity.ts';
import {
  EMPTY_PAYLOAD_SHA256,
  canonicalQuery,
  encodeKeyPath,
  presignUrl,
  sha256Hex,
  signRequest,
  UNSIGNED_PAYLOAD,
  type SigV4Credentials,
} from './sigv4.ts';

/** The account a credential opens: the endpoint's origin and the signing credentials. */
export interface S3Account {
  /** `https://host[:port]`. */
  readonly origin: string;
  readonly host: string;
  /** The endpoint's base path, `''` or `/seg[/seg…]` without a trailing slash. */
  readonly basePath: string;
  readonly credentials: SigV4Credentials;
}

export const DEFAULT_REGION = 'auto';

/** The longest answer read: a page of 1000 keys is well under it. */
export const MAX_ANSWER_BYTES = 2_000_000;

const REGION = /^[a-z0-9-]{1,32}$/;
const ACCESS_KEY_ID = /^[A-Za-z0-9._-]{1,128}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
// Unreserved characters only, so the path is its own SigV4 encoding; no segment starts with a dot.
const BASE_PATH_SEGMENT = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,127}$/;

/** `''`, `/` or up to eight such segments, a trailing `/` allowed; split, never one pattern. */
function basePathAllowed(pathname: string): boolean {
  const trimmed = pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (trimmed === '') return true;
  const [lead, ...segments] = trimmed.split('/');
  return (
    lead === '' &&
    segments.length <= 8 &&
    segments.every((segment) => BASE_PATH_SEGMENT.test(segment))
  );
}

/** The endpoint the person typed, its path a base path, or the sentence that refuses it. */
export function endpointOrigin(value: unknown): URL | string {
  if (typeof value !== 'string' || value.trim() === '') return 'the endpoint is missing.';
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return 'the endpoint is not a URL.';
  }
  if (url.protocol !== 'https:') return 'the endpoint must start with https://.';
  if (url.username !== '' || url.password !== '') {
    return 'the endpoint must not carry a user name or a password: use the key fields.';
  }
  if (url.search !== '' || url.hash !== '') {
    return 'the endpoint carries no query string nor fragment: the bucket is named by each call.';
  }
  if (!basePathAllowed(url.pathname)) {
    return 'the endpoint path is segments of letters, digits, -, _, . and ~ (https://<project>.supabase.co/storage/v1/s3).';
  }
  return url;
}

/**
 * Narrow the secret the host hands the plugin. `CredentialKindMismatch` on another kind;
 * `CredentialRefusal`, a sentence the person reads, on a malformed field.
 */
export function s3Account(secret: CredentialSecret): S3Account {
  const key = expectCredentialKind(SERVICE_ID, secret, 'api-key');
  const origin = endpointOrigin(key.fields[FIELD.endpoint]);
  if (typeof origin === 'string') throw new CredentialRefusal(`${SERVICE_ID}: ${origin}`);
  const region = (key.fields[FIELD.region] ?? '').trim() || DEFAULT_REGION;
  if (!REGION.test(region)) {
    throw new CredentialRefusal(`${SERVICE_ID}: the region is lower-case letters, digits and -.`);
  }
  const accessKeyId = (key.fields[FIELD.accessKeyId] ?? '').trim();
  if (!ACCESS_KEY_ID.test(accessKeyId)) {
    throw new CredentialRefusal(`${SERVICE_ID}: the access key id is malformed.`);
  }
  const secretAccessKey = (key.fields[FIELD.secretAccessKey] ?? '').trim();
  if (secretAccessKey === '' || CONTROL.test(secretAccessKey)) {
    throw new CredentialRefusal(`${SERVICE_ID}: the secret access key is missing or malformed.`);
  }
  return {
    origin: origin.origin,
    host: origin.host,
    basePath: origin.pathname.replace(/\/+$/, ''),
    credentials: { accessKeyId, secretAccessKey, region, service: SIGV4_SERVICE },
  };
}

/** One request on a bucket, or on the endpoint itself (`ListBuckets`). */
export interface S3Request {
  readonly method: 'GET' | 'HEAD' | 'PUT' | 'DELETE';
  readonly bucket?: string;
  /** The object key, not encoded. */
  readonly key?: string;
  readonly query?: readonly (readonly [string, string])[];
  readonly body?: Uint8Array<ArrayBuffer>;
  /**
   * A body sent as it arrives, of exactly `size` bytes (an upload up the gateway's link): signed
   * `UNSIGNED-PAYLOAD`, so it is never held to be hashed, and sent with its `Content-Length`.
   */
  readonly stream?: { readonly body: ReadableStream<Uint8Array>; readonly size: number };
  readonly contentType?: string;
}

export interface S3Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
}

/** The encoded path of a request under the base path: `/`, `/<bucket>` or `/<bucket>/<key>`. */
export function pathOf(bucket?: string, key?: string): string {
  if (bucket === undefined) return '/';
  return key === undefined ? `/${bucket}` : `/${bucket}/${encodeKeyPath(key)}`;
}

/** How messages name a request: method and path, never the query string. */
const describe = (request: S3Request): string =>
  `${SERVICE_ID} ${request.method} ${pathOf(request.bucket, request.key)}`;

/** The S3 error code of a failed answer (`<Code>AccessDenied</Code>`), or `null`. */
export function errorCode(text: string): string | null {
  return /<Code>([A-Za-z0-9.]{1,64})<\/Code>/.exec(text)?.[1] ?? null;
}

/**
 * Send one signed request and return the answer, success or not: `expectOk` turns a failure
 * into the typed error. The secret signs the request and goes nowhere else.
 */
export async function s3Send(
  ctx: Pick<AccountContext, 'fetch' | 'signal'>,
  account: S3Account,
  request: S3Request,
): Promise<S3Answer> {
  const path = account.basePath + pathOf(request.bucket, request.key);
  const query = request.query ?? [];
  const payloadHash = request.stream
    ? UNSIGNED_PAYLOAD
    : request.body
      ? sha256Hex(request.body)
      : EMPTY_PAYLOAD_SHA256;
  const signed = signRequest(
    {
      method: request.method,
      host: account.host,
      path,
      query,
      ...(request.contentType ? { headers: { 'content-type': request.contentType } } : {}),
      payloadHash,
    },
    account.credentials,
    new Date(),
  );
  const { host: _host, ...headers } = signed.headers;
  // The query as it was signed: RFC 3986 encoded, sorted.
  const search = query.length === 0 ? '' : `?${canonicalQuery(query)}`;
  const response = await ctx.fetch(`${account.origin}${path}${search}`, {
    method: request.method,
    redirect: 'error',
    headers: request.stream
      ? { ...headers, 'content-length': String(request.stream.size) }
      : headers,
    ...(request.body ? { body: request.body } : {}),
    // A stream body needs `duplex: 'half'` (Fetch standard).
    ...(request.stream ? { body: request.stream.body, duplex: 'half' as const } : {}),
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  const text =
    request.method === 'HEAD'
      ? ''
      : await readBoundedText(response, MAX_ANSWER_BYTES, describe(request));
  return { status: response.status, headers: response.headers, text };
}

/**
 * The answer when its status is 2xx; otherwise the failure, typed: `UpstreamAuthError` for 401
 * and 403, `UpstreamHttpError` else, naming the request and the S3 error code only.
 */
export function expectOk(answer: S3Answer, request: S3Request): S3Answer {
  if (answer.status >= 200 && answer.status < 300) return answer;
  const code = errorCode(answer.text);
  const message = `${describe(request)} failed with HTTP ${answer.status}${code ? ` (${code})` : ''}`;
  if (answer.status === 401 || answer.status === 403) {
    throw new UpstreamAuthError(message, answer.status);
  }
  throw new UpstreamHttpError(message, answer.status);
}

/** A presigned read link to one object, valid `expiresIn` seconds from `now`. */
export function readLink(
  account: S3Account,
  bucket: string,
  key: string,
  expiresIn: number,
  now: Date,
): string {
  return presignUrl(
    {
      method: 'GET',
      origin: account.origin,
      path: account.basePath + pathOf(bucket, key),
      expiresIn,
    },
    account.credentials,
    now,
  );
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** XML text with its entities decoded. */
export function xmlText(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, name: string) => {
    if (name.startsWith('#x')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return ENTITIES[name] ?? whole;
  });
}

/** The inner text of each `<tag>…</tag>` of `xml`, in order: plain string search, no pattern. */
export function xmlBlocks(xml: string, tag: string): string[] {
  const out: string[] = [];
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  let from = 0;
  for (;;) {
    const start = xml.indexOf(open, from);
    if (start < 0) return out;
    const end = xml.indexOf(close, start + open.length);
    if (end < 0) return out;
    out.push(xml.slice(start + open.length, end));
    from = end + close.length;
  }
}

/** The decoded text of the first `<tag>` of `xml`, or `null`. */
export function xmlValue(xml: string, tag: string): string | null {
  const block = xmlBlocks(xml, tag)[0];
  return block === undefined ? null : xmlText(block);
}
