/**
 * The upload link — a protocol door of the host (spec §4.1 quinquies; ADR
 * an-upload-link-is-a-door-of-the-host, protocol-doors-belong-to-the-host).
 * Host-agnostic `Request → Response`; `src/app/upload/[...path]/route.ts` is a one-line adapter.
 *
 *   PUT /upload/<service>/<secret>     one upload, streamed to the plugin's `objectUpload.put`
 *
 * Order of a request:
 *
 *   path        the service and the secret; anything else is not found
 *   method      PUT only
 *   service     the plugin the segment names, if it declares `objectUpload`; else not found
 *   link        the row of the secret's SHA-256: none, used or expired → refused
 *   length      `Content-Length` must be the announced size, before anything is read
 *   mission     still active; the account's credential still resolves
 *   claim       one write sets `used_at`: a second PUT, even a concurrent one, is refused
 *   stream      the body, bounded to the announced size, handed to `put` as it arrives
 *   audit       one entry under `objectUpload.uploadTool`, allowed, with the bytes and any failure
 *
 * No login: the secret is the authority. It is never logged, never stored, never sent upstream.
 * A refusal before the claim leaves the link usable; once claimed, a failure consumes it.
 * Nothing here imports `next`.
 */
import { fingerprintArguments, type AuditWriter, type CallAuditEntry } from '@vaubaan/gateway-core';
import {
  isUpstreamAuthError,
  isUpstreamHttpError,
  type PluginRegistry,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import { upstreamErrorClassName } from '@vaubaan/gateway-core';

import type { CredentialBroker, ResolvedCredential } from '../accounts/credentials';
import type { MissionAdmission } from '../execution/admission';
import type { Logger } from '../logging';
import type { PluginCallGate } from '../plugins/call-gate';
import type { MissionsRepo, UploadLinkRecord, UploadLinksRepo } from '../store';
import type { Clock } from '../store/clock';
import { secretHashOf, UPLOAD_DOOR_SEGMENT } from './links';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_GONE = 410;
const HTTP_LENGTH_REQUIRED = 411;
const HTTP_BAD_GATEWAY = 502;

/** A secret as `links.ts` writes it: 32 bytes, base64url, no padding. */
const SECRET_SHAPE = /^[A-Za-z0-9_-]{43}$/;
const SERVICE_SHAPE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const UPLOAD_ERROR_MAX_LENGTH = 200;

export interface UploadDoorDeps {
  readonly registry: PluginRegistry;
  readonly links: Pick<UploadLinksRepo, 'find' | 'claim'>;
  readonly missions: Pick<MissionsRepo, 'getById'>;
  readonly credentials: Pick<CredentialBroker, 'resolve' | 'contextOf'>;
  /** The address the audit names: the execution door's own reading of it. */
  readonly admission: Pick<MissionAdmission, 'clientOf'>;
  /** The execution door's audit writer: an upload is an entry of the mission's audit. */
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Holds the service against a swap of its plugin's version; absent: nothing held. */
  readonly callGate?: PluginCallGate;
}

/** `/upload/<service>/<secret>` → its two segments, or `null`. */
export function parseUploadPath(url: URL): { service: string; secret: string } | null {
  if (!url.pathname.startsWith(UPLOAD_DOOR_SEGMENT)) return null;
  const rest = url.pathname.slice(UPLOAD_DOOR_SEGMENT.length).split('/');
  if (rest.length !== 2) return null;
  const [service = '', secret = ''] = rest;
  return SERVICE_SHAPE.test(service) && SECRET_SHAPE.test(secret) ? { service, secret } : null;
}

function text(status: number, sentence: string, headers: Record<string, string> = {}): Response {
  return new Response(`${sentence}\n`, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

/** Ends with an error once more bytes than the link takes went through, or fewer at the end. */
function bounded(size: number): TransformStream<Uint8Array, Uint8Array> & { count(): number } {
  let seen = 0;
  const stream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      seen += chunk.byteLength;
      if (seen > size) {
        controller.error(
          new UploadBodyError(`the body is larger than the ${size} bytes announced`),
        );
        return;
      }
      controller.enqueue(chunk);
    },
    flush(controller) {
      if (seen !== size) {
        controller.error(
          new UploadBodyError(`the body ended after ${seen} of the ${size} bytes announced`),
        );
      }
    },
  });
  return Object.assign(stream, { count: () => seen });
}

/** The body broke its link's size: the upload stops, the service stores nothing. */
export class UploadBodyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadBodyError';
  }
}

/** What the person who runs `curl` reads when the service refused: the plugin's typed words. */
function failureSentence(err: unknown): string {
  if (err instanceof UploadBodyError) return `Upload stopped: ${err.message}. Ask a new link.`;
  if (isUpstreamHttpError(err) || isUpstreamAuthError(err)) {
    return `The service refused the upload: ${err.message.slice(0, 300)}. Ask a new link.`;
  }
  return 'The upload failed before the service confirmed it. Ask a new link.';
}

function statusOf(err: unknown): number | null {
  if (isUpstreamAuthError(err)) return err.upstreamStatus ?? null;
  if (isUpstreamHttpError(err)) return err.status;
  return null;
}

export class UploadDoor {
  constructor(private readonly deps: UploadDoorDeps) {}

  async handle(request: Request): Promise<Response> {
    const path = parseUploadPath(new URL(request.url));
    if (!path) return text(HTTP_NOT_FOUND, 'Not an upload link.');
    if (request.method !== 'PUT') {
      return text(HTTP_METHOD_NOT_ALLOWED, 'An upload link takes one PUT.', { Allow: 'PUT' });
    }
    const registered = this.deps.registry.objectUploadOf(path.service);
    if (!registered) return text(HTTP_NOT_FOUND, 'Not an upload link.');
    if (!this.deps.callGate) return this.serve(request, registered.plugin, path.secret);
    // One version of the plugin for the whole upload (`plugins/call-gate.ts`).
    const release = await this.deps.callGate.enter(path.service);
    try {
      return await this.serve(request, registered.plugin, path.secret);
    } finally {
      release();
    }
  }

  private async serve(request: Request, plugin: ServicePlugin, secret: string): Promise<Response> {
    const upload = plugin.objectUpload!;
    const ask = `Ask a new one with ${upload.linkTool}.`;
    const hash = secretHashOf(secret);
    const link = await this.deps.links.find(plugin.id, hash);
    if (!link) return text(HTTP_NOT_FOUND, `This upload link is unknown. ${ask}`);
    const now = this.deps.clock.now();
    if (link.usedAt !== null) return text(HTTP_GONE, `This upload link was already used. ${ask}`);
    if (Date.parse(link.expiresAt) <= now.getTime()) {
      return text(HTTP_GONE, `This upload link expired at ${link.expiresAt}. ${ask}`);
    }

    const declared = request.headers.get('content-length');
    if (declared === null || !/^\d+$/.test(declared)) {
      return text(
        HTTP_LENGTH_REQUIRED,
        `Send the file with its length (curl -T <file>): this link takes exactly ${link.size} bytes.`,
      );
    }
    if (Number(declared) !== link.size) {
      return text(
        HTTP_BAD_REQUEST,
        `This link takes exactly ${link.size} bytes; this body declares ${declared}. Nothing was sent.`,
      );
    }

    const mission = await this.deps.missions.getById(link.missionId);
    if (!mission || mission.status !== 'active') {
      return text(HTTP_FORBIDDEN, 'The mission that made this link is no longer active.');
    }
    let resolved: ResolvedCredential;
    try {
      resolved = await this.deps.credentials.resolve(link.accountId);
    } catch {
      // expected: a revoked, expired or missing account: the upload is refused, nothing sent
      return text(HTTP_FORBIDDEN, 'The account of this link is no longer active.');
    }
    if (resolved.plugin.id !== plugin.id) return text(HTTP_NOT_FOUND, 'Not an upload link.');

    if (!(await this.deps.links.claim(plugin.id, hash, now.toISOString()))) {
      return text(HTTP_GONE, `This upload link was already used. ${ask}`);
    }
    if (!request.body) return text(HTTP_BAD_REQUEST, 'The PUT carries no body.');
    return this.stream(request, request.body, link, resolved);
  }

  private async stream(
    request: Request,
    body: ReadableStream<Uint8Array>,
    link: UploadLinkRecord,
    resolved: ResolvedCredential,
  ): Promise<Response> {
    const upload = resolved.plugin.objectUpload!;
    const counted = bounded(link.size);
    const started = performance.now();
    let answer: Readonly<Record<string, unknown>> | null = null;
    let failure: unknown = null;
    try {
      answer = await upload.put(this.deps.credentials.contextOf(resolved, request.signal), {
        target: link.target,
        size: link.size,
        body: body.pipeThrough(counted),
      });
    } catch (err) {
      failure = err;
    }
    const latency = Math.round(performance.now() - started);
    await this.audit(request, link, upload.uploadTool, {
      latency,
      bytes: counted.count(),
      failure,
    });
    if (failure !== null || answer === null) {
      this.deps.logger.warn('upload failed', {
        service: resolved.plugin.id,
        mission_id: link.missionId,
        error: upstreamErrorClassName(failure),
      });
      const status = failure instanceof UploadBodyError ? HTTP_BAD_REQUEST : HTTP_BAD_GATEWAY;
      return text(status, failureSentence(failure));
    }
    this.deps.logger.info('upload stored', {
      service: resolved.plugin.id,
      mission_id: link.missionId,
      bytes: counted.count(),
    });
    return new Response(`${JSON.stringify(answer, null, 2)}\n`, {
      status: HTTP_OK,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  private async audit(
    request: Request,
    link: UploadLinkRecord,
    tool: string,
    outcome: { latency: number; bytes: number; failure: unknown },
  ): Promise<void> {
    const client = this.deps.admission.clientOf(request);
    const status = statusOf(outcome.failure);
    const entry: CallAuditEntry = {
      kind: 'call',
      ts: this.deps.clock.now().toISOString(),
      mission_id: link.missionId,
      token_id: link.tokenId,
      token_holder: link.tokenHolder,
      mission_log_id: null,
      account_id: link.accountId,
      resource_ref: link.resourceRef,
      tool,
      arguments_hash: fingerprintArguments({ target: link.target, size: link.size }),
      slices_executed: [],
      risks_touched: [],
      accepted_risks_snapshot: [],
      decision: 'allowed',
      refusal_code: null,
      refusal_reason: null,
      approval_id: null,
      remaining_budget: null,
      agent_label: link.agentLabel,
      upstream_latency_ms: outcome.latency,
      request_bytes: outcome.bytes,
      response_bytes: null,
      upstream_error:
        outcome.failure === null
          ? null
          : `${upstreamErrorClassName(outcome.failure)}${status === null ? '' : ` (HTTP ${status})`}`.slice(
              0,
              UPLOAD_ERROR_MAX_LENGTH,
            ),
      client_ip: client.ip,
      client_user_agent: client.user_agent,
    };
    try {
      await this.deps.audit.write(entry);
    } catch (err) {
      this.deps.logger.error('upload not audited', { error: upstreamErrorClassName(err) });
    }
  }
}
