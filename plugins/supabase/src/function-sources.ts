/**
 * `get_function_body` : the source files a deployed edge function runs,
 * described file by file (path, size, SHA-256), never their content.
 *
 * Asked with `Accept: multipart/form-data`, the way `supabase functions
 * download --use-api` asks : Supabase unbundles the deployment server-side.
 * The reading follows the CLI's (supabase/cli,
 * apps/cli/src/shared/functions/download.ts) : a `metadata` field (JSON,
 * `deno2_entrypoint_path` or `entrypoint_path`), then one part per file,
 * named by its `Supabase-Path` header, else by the `filename*` / `filename`
 * of its `Content-Disposition`. Observed 2027-01-01 (P1070) : no
 * `Supabase-Path`, each file as `filename="source/<path it was sent as>"`,
 * its bytes those sent.
 *
 * A deployment Supabase does not unbundle answers the bundle's size and
 * SHA-256, with Supabase's reason.
 */

import {
  DEFAULT_MAX_ANSWER_BYTES,
  UpstreamProtocolError,
  describeUrl,
  readBounded,
  upstreamFailure,
  type UpstreamIo,
} from '@vaubaan/plugin-sdk';

import { sha256Hex, type SentFile } from './functions.ts';
import { SUPABASE_API_BASE } from './identity.ts';

/** Statuses that say nothing about the bundle : the same GET without multipart would fail alike. */
const NO_FALLBACK = new Set([401, 403, 404, 429]);

/** One part of a multipart answer : its headers, lowercase, and its bytes. */
interface Part {
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

/** Read the deployed source files of function `slug`, or the bundle when Supabase cannot unbundle it. */
export async function functionSources(
  io: UpstreamIo,
  token: string,
  ref: string,
  slug: string,
): Promise<unknown> {
  const url = `${SUPABASE_API_BASE}/projects/${ref}/functions/${slug}/body`;
  const what = `GET ${describeUrl(url)}`;
  const res = await get(io, url, token, 'multipart/form-data');
  if (!res.ok) {
    const failure = await upstreamFailure(res, what);
    if (NO_FALLBACK.has(res.status)) throw failure;
    return bundleDigest(io, url, token, what, failure.message);
  }
  const contentType = res.headers.get('content-type') ?? '';
  const bytes = await readBounded(res, DEFAULT_MAX_ANSWER_BYTES, what);
  if (!contentType.toLowerCase().startsWith('multipart/')) {
    return {
      files: null,
      reason: `Supabase answered ${contentType || 'no media type'}, not the source files.`,
      bundle: {
        size_bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
        content_type: contentType || null,
      },
    };
  }
  return describeSources(bytes, contentType, what);
}

/** The bundle, described without its bytes, when the multipart read failed with `reason`. */
async function bundleDigest(
  io: UpstreamIo,
  url: string,
  token: string,
  what: string,
  reason: string,
): Promise<unknown> {
  const res = await get(io, url, token, '*/*');
  if (!res.ok) throw await upstreamFailure(res, what);
  const bytes = await readBounded(res, DEFAULT_MAX_ANSWER_BYTES, what);
  return {
    files: null,
    reason,
    bundle: {
      size_bytes: bytes.byteLength,
      sha256: sha256Hex(bytes),
      content_type: res.headers.get('content-type'),
    },
  };
}

function get(io: UpstreamIo, url: string, token: string, accept: string): Promise<Response> {
  return io.fetch(url, {
    method: 'GET',
    redirect: 'error',
    headers: { authorization: `Bearer ${token}`, accept },
    ...(io.signal ? { signal: io.signal } : {}),
  });
}

/** `{ entrypoint_path, files }` from a multipart answer : each file's path, size and SHA-256. */
export function describeSources(
  bytes: Uint8Array,
  contentType: string,
  what: string,
): { entrypoint_path: string | null; files: SentFile[] } {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
  if (boundary === undefined)
    throw new UpstreamProtocolError(`${what}: the multipart answer names no boundary`);
  let entrypoint: string | null = null;
  const files: SentFile[] = [];
  for (const part of splitParts(bytes, boundary, what)) {
    const name = partPath(part.headers, what);
    if (name !== '') {
      files.push({ name, size_bytes: part.body.byteLength, sha256: sha256Hex(part.body) });
    } else if (fieldName(part.headers, what) === 'metadata') {
      entrypoint = metadataEntrypoint(part.body, what);
    }
  }
  return { entrypoint_path: entrypoint, files };
}

function metadataEntrypoint(body: Uint8Array, what: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body)) as unknown;
  } catch {
    throw new UpstreamProtocolError(`${what}: the metadata field is not JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  for (const key of ['deno2_entrypoint_path', 'entrypoint_path']) {
    const value = record[key];
    if (typeof value === 'string' && value !== '') return value;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Multipart, byte by byte : a file's SHA-256 is of its exact bytes, so the
// body is never decoded as text.

const CRLF_CRLF = new TextEncoder().encode('\r\n\r\n');

function splitParts(payload: Uint8Array, boundary: string, what: string): Part[] {
  const encoder = new TextEncoder();
  const delimiter = encoder.encode(`--${boundary}`);
  const next = encoder.encode(`\r\n--${boundary}`);
  const parts: Part[] = [];
  let at = indexOf(payload, delimiter, 0);
  if (at < 0)
    throw new UpstreamProtocolError(`${what}: the multipart answer has no opening boundary`);
  for (;;) {
    let start = at + delimiter.length;
    if (payload[start] === 45 && payload[start + 1] === 45) return parts; // "--" : the closing boundary
    if (payload[start] === 13 && payload[start + 1] === 10) start += 2;
    const separator = indexOf(payload, CRLF_CRLF, start);
    if (separator < 0)
      throw new UpstreamProtocolError(`${what}: a multipart part has no header end`);
    const bodyStart = separator + CRLF_CRLF.length;
    const end = nextBoundary(payload, next, bodyStart);
    if (end < 0)
      throw new UpstreamProtocolError(`${what}: the multipart answer has no closing boundary`);
    parts.push({
      headers: partHeaders(new TextDecoder().decode(payload.subarray(start, separator))),
      body: payload.subarray(bodyStart, end),
    });
    at = end + 2;
  }
}

/** The next `\r\n--boundary` followed by `\r\n` or `--` : a boundary-like run inside a file is not one. */
function nextBoundary(payload: Uint8Array, prefix: Uint8Array, from: number): number {
  for (let at = indexOf(payload, prefix, from); at >= 0; at = indexOf(payload, prefix, at + 1)) {
    const a = payload[at + prefix.length];
    const b = payload[at + prefix.length + 1];
    if ((a === 45 && b === 45) || (a === 13 && b === 10)) return at;
  }
  return -1;
}

function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number): number {
  const last = haystack.length - needle.length;
  outer: for (let i = from; i <= last; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function partHeaders(raw: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of raw.split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return headers;
}

/** The file's path : `Supabase-Path`, else the `Content-Disposition` filename ; '' for a plain field. */
function partPath(headers: Readonly<Record<string, string>>, what: string): string {
  const path = headers['supabase-path'];
  if (path !== undefined && path !== '') return path;
  const disposition = headers['content-disposition'];
  if (disposition === undefined) return '';
  const encoded = dispositionParam(disposition, 'filename*', what);
  if (encoded !== undefined) return decodeRfc5987(encoded, what);
  return dispositionParam(disposition, 'filename', what) ?? '';
}

function fieldName(headers: Readonly<Record<string, string>>, what: string): string | undefined {
  const disposition = headers['content-disposition'];
  return disposition === undefined ? undefined : dispositionParam(disposition, 'name', what);
}

type DispositionParam = 'name' | 'filename' | 'filename*';

/** Each parameter's two spellings, quoted then bare : fixed patterns, one per parameter. */
const DISPOSITION_PATTERNS: Readonly<Record<DispositionParam, readonly [RegExp, RegExp]>> = {
  name: [/(?:^|;)\s*name="((?:[^"\\]|\\.)*)"/i, /(?:^|;)\s*name=([^;]*)/i],
  filename: [/(?:^|;)\s*filename="((?:[^"\\]|\\.)*)"/i, /(?:^|;)\s*filename=([^;]*)/i],
  'filename*': [/(?:^|;)\s*filename\*="((?:[^"\\]|\\.)*)"/i, /(?:^|;)\s*filename\*=([^;]*)/i],
};

function dispositionParam(
  disposition: string,
  param: DispositionParam,
  what: string,
): string | undefined {
  const [quotedPattern, barePattern] = DISPOSITION_PATTERNS[param];
  const quoted = quotedPattern.exec(disposition);
  if (quoted) return quoted[1]!.replaceAll('\\"', '"');
  const bare = barePattern.exec(disposition);
  if (!bare) return undefined;
  const token = bare[1]!.trim();
  if (token !== '' && !token.startsWith('"') && !/\s/.test(token)) return token;
  throw new UpstreamProtocolError(`${what}: a part's Content-Disposition has a malformed ${param}`);
}

/** RFC 5987 `charset'lang'percent-encoded`, UTF-8 or US-ASCII only. */
function decodeRfc5987(value: string, what: string): string {
  const first = value.indexOf("'");
  const second = first < 0 ? -1 : value.indexOf("'", first + 1);
  const charset = first < 0 ? '' : value.slice(0, first).toLowerCase();
  if (second < 0 || (charset !== 'utf-8' && charset !== 'us-ascii')) {
    throw new UpstreamProtocolError(`${what}: a part's filename* is malformed`);
  }
  try {
    return decodeURIComponent(value.slice(second + 1));
  } catch {
    throw new UpstreamProtocolError(`${what}: a part's filename* is malformed`);
  }
}
