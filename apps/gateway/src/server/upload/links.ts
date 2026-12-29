/**
 * Makes the one-time upload links (spec §4.1 quinquies; ADR an-upload-link-is-a-door-of-the-host).
 * The upstream stage gives `openUploadLink` to a plugin's `objectUpload.linkTool` only, once that
 * call was decided: the link is bound to the call's mission, token and account, never to what the
 * plugin could name. The secret leaves in the URL once; the store keeps its SHA-256.
 */
import { createHash, randomBytes } from 'node:crypto';

import type { CallRequest, MissionContext } from '@vaubaan/gateway-core';
import {
  UPLOAD_LINK_TTL_SECONDS,
  UPLOAD_MAX_BYTES,
  type OpenUploadLink,
  type UploadLinkRequest,
} from '@vaubaan/plugin-sdk';

import type { UploadLinksRepo } from '../store';
import type { Clock } from '../store/clock';

/** The path segment of the door: `<public_url>/upload/<service>/<secret>`. */
export const UPLOAD_DOOR_SEGMENT = '/upload/';

/** Bytes of randomness in a secret: 32, written base64url (43 characters). */
const SECRET_BYTES = 32;

const MS_PER_SECOND = 1000;

/** The store key of a secret: SHA-256 hex. */
export function secretHashOf(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

/** The URL of one link. */
export function uploadLinkUrl(publicUrl: URL, serviceId: string, secret: string): string {
  return `${publicUrl.href.replace(/\/+$/, '')}${UPLOAD_DOOR_SEGMENT}${serviceId}/${secret}`;
}

/** Why the host refuses to make a link: the plugin passed what its own checks should have. */
export class UploadLinkRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadLinkRequestError';
  }
}

function checked(request: UploadLinkRequest): UploadLinkRequest {
  if (typeof request.resource !== 'string' || request.resource === '') {
    throw new UploadLinkRequestError('an upload link names the resource its object goes in');
  }
  const target = request.target as unknown;
  if (
    typeof target !== 'object' ||
    target === null ||
    Object.values(target).some((value) => typeof value !== 'string')
  ) {
    throw new UploadLinkRequestError('an upload link target maps strings to strings');
  }
  if (!Number.isSafeInteger(request.size) || request.size < 1 || request.size > UPLOAD_MAX_BYTES) {
    throw new UploadLinkRequestError(
      `an upload link takes 1 to ${UPLOAD_MAX_BYTES} bytes, not ${String(request.size)}`,
    );
  }
  return request;
}

export interface UploadLinkMakerDeps {
  readonly links: Pick<UploadLinksRepo, 'add'>;
  readonly publicUrl: URL;
  readonly clock: Clock;
}

/** What the upstream stage asks for one decided call of a link tool. */
export type UploadLinkMaker = (
  ctx: MissionContext,
  call: CallRequest,
  accountId: string,
  serviceId: string,
) => OpenUploadLink;

export function createUploadLinkMaker(deps: UploadLinkMakerDeps): UploadLinkMaker {
  return (ctx, call, accountId, serviceId) => async (request) => {
    const { resource, target, size } = checked(request);
    const secret = randomBytes(SECRET_BYTES).toString('base64url');
    const expiresAt = new Date(
      deps.clock.now().getTime() + UPLOAD_LINK_TTL_SECONDS * MS_PER_SECOND,
    ).toISOString();
    await deps.links.add({
      secretHash: secretHashOf(secret),
      service: serviceId,
      missionId: ctx.mission.id,
      accountId,
      resourceRef: resource,
      target: { ...target },
      size,
      tokenId: ctx.token.id,
      tokenHolder: ctx.token.name,
      agentLabel: call.agent_label,
      expiresAt,
    });
    return { url: uploadLinkUrl(deps.publicUrl, serviceId, secret), expiresAt, size };
  };
}
