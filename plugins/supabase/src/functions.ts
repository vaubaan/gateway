/**
 * Edge function bundles through the Management API : what `deploy_function`
 * sends and what `get_function_body` reads back. Both bodies are not JSON.
 *
 *   POST /functions/deploy?slug=…   multipart/form-data only (a JSON body answers
 *                                   400 "Invalid multipart boundary")
 *   GET  /functions/{slug}/body     the deployed bundle as a binary file
 */

import { createHash } from 'node:crypto';

import {
  DEFAULT_MAX_ANSWER_BYTES,
  ExecutorRefusal,
  anyJson,
  describeUrl,
  httpJson,
  isRecord,
  readBounded,
  upstreamFailure,
  type UpstreamIo,
} from '@vaubaan/plugin-sdk';

import { SUPABASE_API_BASE } from './identity.ts';

/** One file of a deployment as the gateway sent it : its path, its UTF-8 size and SHA-256. */
export interface SentFile {
  readonly name: string;
  readonly size_bytes: number;
  readonly sha256: string;
}

/** The SHA-256 of `bytes`, in lowercase hex, as `sha256sum` prints it. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Deploy the bundle of `args.files` as function `slug` ; answers Supabase's
 * answer as it is, and what the gateway sent, file by file : the agent
 * compares each `sha256` with its own copy's.
 */
export async function deployFunctionFiles(
  io: UpstreamIo,
  token: string,
  ref: string,
  slug: string,
  args: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const query = new URLSearchParams({ slug }).toString();
  const { form, sent } = deployForm(args);
  const answer = await httpJson(
    io,
    {
      url: `${SUPABASE_API_BASE}/projects/${ref}/functions/deploy?${query}`,
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      rawBody: form,
    },
    anyJson,
  );
  return isRecord(answer) ? { ...answer, sent_files: sent } : { answer, sent_files: sent };
}

/** The deployment's settings, as the `metadata` field carries them. */
export function deployMetadata(args: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const metadata: Record<string, unknown> = { entrypoint_path: args.entrypoint_path };
  for (const key of ['import_map_path', 'verify_jwt'] as const) {
    if (args[key] !== undefined) metadata[key] = args[key];
  }
  return metadata;
}

/**
 * The multipart body of `POST /functions/deploy` : one `metadata` field, the
 * JSON of the deployment's settings, and one `file` part per file of the
 * bundle, named by its path. `fetch` writes the boundary. `sent` describes
 * each file's bytes, as they go in the form.
 */
function deployForm(args: Readonly<Record<string, unknown>>): {
  form: FormData;
  sent: SentFile[];
} {
  const form = new FormData();
  const sent: SentFile[] = [];
  form.append('metadata', JSON.stringify(deployMetadata(args)));
  const files = Array.isArray(args.files) ? (args.files as unknown[]) : [];
  for (const file of files) {
    if (!isRecord(file) || typeof file.name !== 'string' || typeof file.content !== 'string') {
      throw new ExecutorRefusal('files: each entry is { name: string, content: string }.');
    }
    const bytes = new TextEncoder().encode(file.content);
    form.append('file', new Blob([bytes], { type: 'application/typescript' }), file.name);
    sent.push({ name: file.name, size_bytes: bytes.byteLength, sha256: sha256Hex(bytes) });
  }
  return { form, sent };
}

/**
 * What `GET /functions/{slug}/body` serves, described without its bytes :
 * Supabase answers the deployed bundle as a binary file, not JSON and not
 * the source, so the agent gets its size, its SHA-256 and its media type,
 * enough to tell two deployments apart.
 */
export async function functionBodyDigest(
  io: UpstreamIo,
  token: string,
  ref: string,
  slug: string,
): Promise<unknown> {
  const url = `${SUPABASE_API_BASE}/projects/${ref}/functions/${slug}/body`;
  const what = `GET ${describeUrl(url)}`;
  const res = await io.fetch(url, {
    method: 'GET',
    redirect: 'error',
    headers: { authorization: `Bearer ${token}` },
    ...(io.signal ? { signal: io.signal } : {}),
  });
  if (!res.ok) throw await upstreamFailure(res, what);
  const bytes = await readBounded(res, DEFAULT_MAX_ANSWER_BYTES, what);
  return {
    size_bytes: bytes.byteLength,
    sha256: sha256Hex(bytes),
    content_type: res.headers.get('content-type'),
  };
}
