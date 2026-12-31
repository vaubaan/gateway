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
  UpstreamProtocolError,
  anyJson,
  describeUrl,
  httpJson,
  isRecord,
  readBounded,
  readBoundedText,
  upstreamFailure,
  type AccountContext,
  type ObjectUpload,
  type UpstreamIo,
} from '@vaubaan/plugin-sdk';

import { supabaseBearerOf } from './credential.ts';
import { projectRefIdent, pathIdent } from './identifiers.ts';
import { SERVICE_ID, SUPABASE_API_BASE } from './identity.ts';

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

// ─────────────────────────────────────────────────────────────────────────────
// Deploy link — one file deployed up the gateway's upload link (spec §4.1 quinquies)
// ─────────────────────────────────────────────────────────────────────────────

/** The largest file a deploy link takes : the plugin's bound, 20 MiB of source. */
export const DEPLOY_LINK_MAX_BYTES = 20 * 1024 * 1024;

/** An entrypoint path : relative, of plain segments, safe inside a multipart header. */
const ENTRYPOINT_PATH =
  /^(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
const ENTRYPOINT_MAX_LENGTH = 200;

/** What a deploy link deploys : read from the call, then from the link's target. */
export interface DeployLinkRequest {
  readonly entrypointPath: string;
  readonly verifyJwt: boolean | undefined;
  readonly size: number;
}

/** The arguments of `create_deploy_link` beside the slug, or the reason they are refused. */
export function readDeployLink(
  args: Readonly<Record<string, unknown>>,
): DeployLinkRequest | string {
  const entrypoint = args.entrypoint_path;
  if (
    typeof entrypoint !== 'string' ||
    entrypoint.length > ENTRYPOINT_MAX_LENGTH ||
    !ENTRYPOINT_PATH.test(entrypoint)
  ) {
    return 'entrypoint_path: a relative path such as `index.ts` (letters, digits, `._-`, `/` between segments).';
  }
  if (args.verify_jwt !== undefined && typeof args.verify_jwt !== 'boolean') {
    return 'verify_jwt: true or false.';
  }
  const size = args.size;
  if (
    !Number.isSafeInteger(size) ||
    (size as number) < 1 ||
    (size as number) > DEPLOY_LINK_MAX_BYTES
  ) {
    return `size: the file's bytes, an integer from 1 to ${DEPLOY_LINK_MAX_BYTES} (20 MiB).`;
  }
  return { entrypointPath: entrypoint, verifyJwt: args.verify_jwt, size: size as number };
}

/** The target a deploy link carries, string to string, as the host keeps it. */
export function deployLinkTarget(
  ref: string,
  slug: string,
  request: DeployLinkRequest,
): Record<string, string> {
  return {
    project_ref: ref,
    slug,
    entrypoint_path: request.entrypointPath,
    verify_jwt: request.verifyJwt === undefined ? '' : String(request.verifyJwt),
  };
}

/**
 * One deployment up the gateway's link (`objectUpload.put`) : the body, the
 * function's one file, streamed inside a multipart body built around it, its
 * SHA-256 computed as it passes. The gateway checked the size ; the body is
 * never held whole. Answers Supabase's answer and the file as received.
 */
export async function putSupabaseDeploy(
  ctx: AccountContext,
  upload: ObjectUpload,
): Promise<Readonly<Record<string, unknown>>> {
  const ref = projectRefIdent(upload.target.project_ref);
  const slug = pathIdent(upload.target.slug);
  const verify = upload.target.verify_jwt;
  const read = readDeployLink({
    entrypoint_path: upload.target.entrypoint_path,
    ...(verify === 'true' || verify === 'false' ? { verify_jwt: verify === 'true' } : {}),
    size: upload.size,
  });
  if (ref === null || slug === null || typeof read === 'string') {
    throw new UpstreamProtocolError(`${SERVICE_ID}: a deploy link names no valid function`);
  }
  const token = supabaseBearerOf(SERVICE_ID, ctx.credential);
  const metadata = deployMetadata({
    entrypoint_path: read.entrypointPath,
    ...(read.verifyJwt === undefined ? {} : { verify_jwt: read.verifyJwt }),
  });
  const boundary = `vaubaan-${crypto.randomUUID()}`;
  const encoder = new TextEncoder();
  const head = encoder.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${read.entrypointPath}"\r\n` +
      'Content-Type: application/typescript\r\n\r\n',
  );
  const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
  const hash = createHash('sha256');
  let received = 0;
  const body = upload.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      start(controller) {
        controller.enqueue(head);
      },
      transform(chunk, controller) {
        hash.update(chunk);
        received += chunk.byteLength;
        controller.enqueue(chunk);
      },
      flush(controller) {
        controller.enqueue(tail);
      },
    }),
  );
  const query = new URLSearchParams({ slug }).toString();
  const url = `${SUPABASE_API_BASE}/projects/${ref}/functions/deploy?${query}`;
  const what = `POST ${describeUrl(url)}`;
  const res = await ctx.fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json',
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'content-length': String(head.byteLength + upload.size + tail.byteLength),
    },
    // A stream body needs `duplex: 'half'` (Fetch standard).
    ...{ body, duplex: 'half' as const },
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  if (!res.ok) throw await upstreamFailure(res, what);
  const text = await readBoundedText(res, DEFAULT_MAX_ANSWER_BYTES, what);
  const answer = parseAnswer(text, what);
  const file: SentFile = {
    name: read.entrypointPath,
    size_bytes: received,
    sha256: hash.digest('hex'),
  };
  return isRecord(answer) ? { ...answer, received_file: file } : { answer, received_file: file };
}

/** Supabase's JSON answer ; an empty one is `null`. */
function parseAnswer(text: string, what: string): unknown {
  if (text.trim() === '') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UpstreamProtocolError(`${what}: the answer is not JSON`);
  }
}
