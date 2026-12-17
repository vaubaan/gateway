/**
 * MCP and JSON-RPC primitives, plus the tool-naming convention every plugin
 * follows.
 *
 * Spec : docs/spec/vaubaan-gateway.md §4.1 (execution surface).
 */

import { brandError, hasErrorBrand } from './brand.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Tool naming — `<service_id_with_underscores>__<local_name>`
// ─────────────────────────────────────────────────────────────────────────────

/** Separator between the service prefix and the local tool name. */
export const TOOL_NAME_SEPARATOR = '__';

/**
 * MCP tool-name prefix for a service id : `cloudflare-dns` → `cloudflare_dns__`.
 * Service ids never contain `_` (see `SERVICE_ID_PATTERN` in risk-id.ts),
 * so the mapping `-` → `_` is reversible.
 */
export function toolPrefixFor(serviceId: string): string {
  return `${serviceId.replaceAll('-', '_')}${TOOL_NAME_SEPARATOR}`;
}

/** The two halves of a tool name, or `null` when the name carries no prefix. */
export interface SplitToolName {
  /** Service id recovered from the prefix (`cloudflare_dns` → `cloudflare-dns`). */
  readonly serviceId: string;
  /** Local tool name, after the separator (`list_branches`). */
  readonly localName: string;
}

/**
 * Split a tool name into its service id and local name. Pure string work ;
 * the caller (the plugin registry) decides whether the service exists.
 */
export function splitToolName(toolName: string): SplitToolName | null {
  const at = toolName.indexOf(TOOL_NAME_SEPARATOR);
  if (at <= 0) return null;
  const prefix = toolName.slice(0, at);
  const localName = toolName.slice(at + TOOL_NAME_SEPARATOR.length);
  if (localName.length === 0 || !/^[a-z][a-z0-9_]*$/.test(prefix)) return null;
  return { serviceId: prefix.replaceAll('_', '-'), localName };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool declarations and results
// ─────────────────────────────────────────────────────────────────────────────

export interface McpToolDeclaration {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties?: Record<string, unknown>;
    required?: string[];
  };
}

/** One content block of a tool result, as the MCP protocol transports it. */
export type McpToolContent =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string }
  | {
      readonly type: 'resource';
      readonly resource: {
        readonly uri: string;
        readonly mimeType?: string;
        readonly text?: string;
      };
    };

/** What a plugin returns from `execute` ; forwarded to the MCP client as is. */
export interface McpToolResult {
  readonly content: readonly McpToolContent[];
  /** Optional machine-readable twin of the text content. */
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly isError?: boolean;
  /**
   * Set by the plugin SDK's `refusalResult` only: the executor declined the
   * call itself (the service did not fail). The host answers the
   * structured refusal `call-declined` instead of this result (spec §4.1),
   * with `hint` when the plugin gave one. Never copied from a service's answer.
   */
  readonly declined?: { readonly hint?: string };
}

// ─────────────────────────────────────────────────────────────────────────────
// Upstream errors (thrown by plugins: 401/403 from the service, any other failed status)
// ─────────────────────────────────────────────────────────────────────────────

export class UpstreamAuthError extends Error {
  readonly upstreamStatus: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'UpstreamAuthError';
    this.upstreamStatus = status;
    brandError(this, 'UpstreamAuthError');
  }
}

/**
 * Whether `x` is an `UpstreamAuthError` (a `CredentialRefusal` included), made
 * by this copy of the SDK or by the copy a pinned plugin carries (`brand.ts`).
 * The host asks this, never `instanceof`.
 */
export function isUpstreamAuthError(x: unknown): x is UpstreamAuthError {
  return hasErrorBrand(x, 'UpstreamAuthError') && typeof x['upstreamStatus'] === 'number';
}

/**
 * A credential refused for a reason the PLUGIN states in its own words: a
 * pasted token that lacks a scope, reaches another organisation, or is not
 * the kind of token the plugin needs; a service that answers "this account
 * may not use this service" in a way the plugin recognises. Unlike any other
 * error, its message may be shown to the person who connects the account
 * (ADR provider-error-text-stays-with-the-agent, amendment of 2026-10-21):
 * the gateway keeps it, on the connect page, in the discovery state and in
 * the audit.
 *
 * Rule for the plugin: the message is a sentence the plugin wrote, with at
 * most values the person typed or identifiers the plugin checked (a scope
 * name, an organisation slug). Never text the service sent, never a part
 * of the credential. Anything quoted from the service goes in an
 * `UpstreamAuthError` instead, which the gateway reduces to its status.
 *
 * It is an `UpstreamAuthError`: everything that treats a rejected credential
 * (refresh, "needs reconnecting") treats this one the same way.
 */
export class CredentialRefusal extends UpstreamAuthError {
  constructor(message: string, status = 401) {
    super(message, status);
    this.name = 'CredentialRefusal';
    brandError(this, 'CredentialRefusal');
  }
}

/** Whether `x` is a `CredentialRefusal`, whatever copy of the SDK made it (`brand.ts`). */
export function isCredentialRefusal(x: unknown): x is CredentialRefusal {
  return hasErrorBrand(x, 'CredentialRefusal') && isUpstreamAuthError(x);
}

/**
 * Thrown by a plugin when the service answered with an HTTP status that is
 * not a credential problem (a 4xx other than 401/403, a 5xx). The host reads
 * `status` for the audit summary and for the telemetry error class; the
 * message is for the agent only.
 */
export class UpstreamHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'UpstreamHttpError';
    this.status = status;
    brandError(this, 'UpstreamHttpError');
  }
}

/**
 * Whether `x` is an `UpstreamHttpError` (an `UpstreamProtocolError` included),
 * whatever copy of the SDK made it (`brand.ts`).
 */
export function isUpstreamHttpError(x: unknown): x is UpstreamHttpError {
  return hasErrorBrand(x, 'UpstreamHttpError') && typeof x['status'] === 'number';
}

/** Where a connection the plugin opens itself (not over HTTP) failed. */
export type ConnectionFailureStage = 'unreachable' | 'timeout' | 'socket' | 'handshake';

/**
 * Thrown by a plugin whose service is reached over a connection of its own (SSH) when
 * the connection fails before any answer: the host unreachable or not answering in
 * time, the socket broken, the protocol's handshake refused. A refused credential is
 * an `UpstreamAuthError` instead. The host logs `stage`, `code` and the message, one
 * line and cleaned; the message is the plugin's sentence and carries no secret: never
 * a key, a passphrase, a fingerprint the connection received, or the server's banner.
 * Since SDK 5.1.0.
 */
export class ServiceConnectionError extends Error {
  readonly stage: ConnectionFailureStage;
  /** The network error code (`ECONNREFUSED`, `EHOSTUNREACH`), or `null`. */
  readonly code: string | null;
  constructor(message: string, stage: ConnectionFailureStage, code: string | null = null) {
    super(message);
    this.name = 'ServiceConnectionError';
    this.stage = stage;
    this.code = code;
    brandError(this, 'ServiceConnectionError');
  }
}

/** Whether `x` is a `ServiceConnectionError`, whatever copy of the SDK made it. */
export function isServiceConnectionError(x: unknown): x is ServiceConnectionError {
  return hasErrorBrand(x, 'ServiceConnectionError') && typeof x['stage'] === 'string';
}

// ─────────────────────────────────────────────────────────────────────────────
// JSON-RPC 2.0
// ─────────────────────────────────────────────────────────────────────────────

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcSuccess {
  jsonrpc: '2.0';
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcError {
  jsonrpc: '2.0';
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;
