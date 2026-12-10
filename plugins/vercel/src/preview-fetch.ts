/**
 * `web_fetch_vercel_url` for an account scoped to one project, served by the
 * plugin itself : Vercel's MCP server rejects such a token (401
 * `invalid_token`, `rest-reads.ts`).
 *
 * Handbook : docs/handbook/services/vercel.md (reads served by the REST API).
 * Intent   : docs/intents/let-my-agent-work-on-preview-branches.md, "Read a page
 *            of my Vercel project's preview with a key scoped to that project".
 *
 * `bindDeployments` has already checked, through `GET /v13/deployments/{host}`,
 * that the URL's host is a deployment of the account's project : the request
 * below goes to that host only. It is a GET over https, on the default port,
 * that follows no redirect : a `Location` is answered to the agent, whose next
 * call is verified again.
 *
 * A protected preview (Vercel Authentication) is read with the project's
 * "Protection Bypass for Automation" secret, read from `GET /v9/projects/{id}`
 * at each call and sent as `x-vercel-protection-bypass`. The secret never
 * reaches the agent : not in the answer, not in a refusal. A protected
 * preview without such a secret is refused with what the owner does at Vercel.
 */

import { ExecutorRefusal, isRecord, readPrefixText, type UpstreamIo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';

/** The header Vercel reads the automation bypass secret from. */
export const PROTECTION_BYPASS_HEADER = 'x-vercel-protection-bypass';

/** The `scope` Vercel gives an automation bypass secret in `protectionBypass`. */
const AUTOMATION_BYPASS_SCOPE = 'automation-bypass';

/** The most of a page the answer carries ; the rest is cut and said so. */
export const PREVIEW_FETCH_MAX_BYTES = 1_000_000;

/** The response headers the answer keeps : what a page check reads, nothing that identifies a viewer. */
const KEPT_HEADERS = [
  'content-type',
  'content-length',
  'cache-control',
  'location',
  'x-robots-tag',
  'x-vercel-cache',
  'x-vercel-id',
] as const;

const HTTP_UNAUTHORIZED = 401;

/** Where the owner creates the secret, said in the refusal. */
export const NO_BYPASS_SECRET =
  `${TOOL.webFetchVercelUrl}: this preview is protected (Vercel Authentication) and the project has no ` +
  '"Protection Bypass for Automation" secret. Ask the owner to create one at Vercel (Project Settings → ' +
  'Deployment Protection → Protection Bypass for Automation), then call again : the plugin reads it ' +
  'itself and never shows it.';

/**
 * The project's automation bypass secret, or `null` : the first key of
 * `protectionBypass` whose `scope` is `automation-bypass`.
 */
export function automationBypassSecret(project: unknown): string | null {
  if (!isRecord(project) || !isRecord(project.protectionBypass)) return null;
  for (const [secret, entry] of Object.entries(project.protectionBypass)) {
    if (isRecord(entry) && entry.scope === AUTOMATION_BYPASS_SCOPE && secret.length > 0) {
      return secret;
    }
  }
  return null;
}

/** The URL the request goes to : https, default port, the verified host. */
export function previewRequestUrl(href: string): URL {
  const url = new URL(href);
  if (url.port !== '') {
    throw new ExecutorRefusal(`${TOOL.webFetchVercelUrl}: url: a deployment URL names no port.`);
  }
  url.protocol = 'https:';
  url.hash = '';
  return url;
}

/** What the tool answers : the page as Vercel served it, cut at `PREVIEW_FETCH_MAX_BYTES`. */
export interface PreviewPage {
  readonly url: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly truncated: boolean;
}

/**
 * GET the page, with the bypass secret when the project has one. A 401 without
 * a secret is the protection : refused with what the owner does. Any other
 * status is the page's answer, shown as it is.
 */
export async function fetchPreview(
  io: UpstreamIo,
  url: URL,
  bypassSecret: string | null,
): Promise<PreviewPage> {
  const res = await io.fetch(url, {
    method: 'GET',
    redirect: 'manual',
    headers: bypassSecret === null ? {} : { [PROTECTION_BYPASS_HEADER]: bypassSecret },
    ...(io.signal !== undefined ? { signal: io.signal } : {}),
  });
  if (res.status === HTTP_UNAUTHORIZED && bypassSecret === null) {
    await res.body?.cancel().catch(() => undefined);
    throw new ExecutorRefusal(NO_BYPASS_SECRET);
  }
  // One byte past the bound says whether the page was cut.
  const read = await readPrefixText(res, PREVIEW_FETCH_MAX_BYTES + 1);
  const truncated = new TextEncoder().encode(read).byteLength > PREVIEW_FETCH_MAX_BYTES;
  const headers: Record<string, string> = {};
  for (const name of KEPT_HEADERS) {
    const value = res.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  return {
    url: url.href,
    status: res.status,
    headers,
    body: truncated ? cutToBytes(read, PREVIEW_FETCH_MAX_BYTES) : read,
    truncated,
  };
}

/** The longest prefix of `text` within `maxBytes` UTF-8 bytes, never splitting a character. */
function cutToBytes(text: string, maxBytes: number): string {
  let bytes = 0;
  let end = 0;
  for (const char of text) {
    const size = new TextEncoder().encode(char).byteLength;
    if (bytes + size > maxBytes) break;
    bytes += size;
    end += char.length;
  }
  return text.slice(0, end);
}
