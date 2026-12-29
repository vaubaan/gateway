/**
 * The upload link (spec vaubaan-gateway §4.1 quinquies; ADR an-upload-link-is-a-door-of-the-host):
 * a file larger than an MCP call goes up `PUT <instance>/upload/<service>/<secret>`, a door of the
 * host opened to a plugin by `ServicePlugin.objectUpload`. Since SDK 6.2.0.
 *
 * The plugin's `linkTool` is an MCP tool decided like any call; its `execute` asks the host for
 * the link through `ExecuteContext.openUploadLink`, handed to that tool only. The host keeps the
 * link (a fingerprint of its secret, the mission, the account, the target, the size), claims it
 * at the first `PUT`, and hands the body as a stream to `put`. The plugin sees neither the
 * mission, the link nor the secret.
 */
import type { AccountContext } from './plugin.ts';

/** How long a link may be used after it was made: 15 minutes. */
export const UPLOAD_LINK_TTL_SECONDS = 900;

/** The largest size a link may announce: 5 GiB, the bound of one S3 `PUT`. */
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024 * 1024;

/**
 * What a link is for: the object the plugin names (for S3 `{ bucket, key, content_type }`),
 * string values only, handed back to `put` as it was, and the size the body must have.
 */
export interface UploadLinkRequest {
  /** The ref of the resource the object goes in (the bucket): the upload's audit entry names it. */
  readonly resource: string;
  readonly target: Readonly<Record<string, string>>;
  /** Bytes, 1 to `UPLOAD_MAX_BYTES`; the `PUT`'s `Content-Length` must be exactly this. */
  readonly size: number;
}

/** The link the host made: its URL (secret included), when it stops working, the size it takes. */
export interface UploadLink {
  readonly url: string;
  /** ISO time. */
  readonly expiresAt: string;
  readonly size: number;
}

/**
 * Makes the link. The host refuses (throws) a target that is not string to string, or a size
 * out of bounds; the plugin checks its own target first and answers the agent in its words.
 */
export type OpenUploadLink = (request: UploadLinkRequest) => Promise<UploadLink>;

/** One upload, as `put` receives it. */
export interface ObjectUpload {
  readonly target: Readonly<Record<string, string>>;
  /** Exactly the announced size: the host stops the stream past it. */
  readonly size: number;
  /** The request body, as it arrives: send it on as it comes, never read it whole. */
  readonly body: ReadableStream<Uint8Array>;
}

export interface ObjectUploadCapability {
  /** The MCP tool whose `execute` calls `openUploadLink` (`<prefix>__create_upload_link`). */
  readonly linkTool: string;
  /**
   * The name each upload is audited under, with the plugin's prefix; NOT an MCP tool (as
   * `gitRemote.pushTool`): an upload is decided when its link is made, never called.
   */
  readonly uploadTool: string;
  /**
   * Sends one upload to the service with the account's credential (`ctx`), streaming the body.
   * Answers what the agent's `curl` prints (the object, its size, the service's ETag); a failure
   * throws, typed as for `execute` (`UpstreamHttpError`, `UpstreamAuthError`).
   */
  put(ctx: AccountContext, upload: ObjectUpload): Promise<Readonly<Record<string, unknown>>>;
}
