/**
 * The execution MCP door (spec §4.1) — host-agnostic `Request → Response`.
 *
 *   POST /mcp          MCP Streamable HTTP, stateless: `tools/list`, `tools/call`
 *   GET  /mcp/catalog  the mission's catalog (tools, resources, remaining budget)
 *
 * Order of a request:
 *
 *   origin        a browser origin other than the instance's is refused (the door
 *                 answers no CORS preflight: agents are not browsers)
 *   bearer        `Authorization: Bearer <mission token>`; missing or unknown →
 *                 401; a token that authenticated once and no longer does —
 *                 rotated, revoked on its own, past its expiry — → 401 whose
 *                 `data.reason` says which (`AUTH_FAILURE_REASONS`, gateway-core):
 *                 the mission may be serving its other tokens, so this is not
 *                 `mission-revoked`;
 *                 a web session or a delegated token → 403
 *                 `wrong-credential-kind` (spec §6 "none crosses over").
 *                 A verified token names itself: every call is attributed to
 *                 its name in the audit and the mission log (spec §8)
 *   context       the mission re-read from the store on every request (spec §10):
 *                 a revoked account's part is lost, its calls refused
 *                 `label-not-in-mission`; no person's access is read, a token keeps
 *                 working whoever made it (A3)
 *   surface rate  requests per minute per mission (spec §6) → 429
 *   protocol      the MCP SDK (`@modelcontextprotocol/server`, v2): 2026-07-28
 *                 requests through `createMcpHandler` (stateless, JSON, upgraded
 *                 to SSE only if a handler emits notifications), 2025-era
 *                 requests through the stateless JSON transport — or, for a
 *                 `tools/call` that carries a `progressToken`, through the
 *                 SDK's stateless SSE fallback
 *   tools/call    `CallPipeline.execute` (gateway-core) with the real stages
 *
 * Streaming (spec §4.1 "the decision is made before the stream starts"). MCP
 * has no partial result: a `tools/call` is answered by one message. What can
 * leave early is `notifications/progress` on the call's own event stream, and
 * only for a caller that sent a `progressToken`. The door hands the pipeline
 * an `onPart` that turns each part a plugin emits into one such notification;
 * the pipeline calls it from its last stage only, so no byte of a result
 * leaves before the mission, resource, risk and budget checks have passed and
 * the credit is counted, and a refused call is answered by its error alone. The
 * complete result still closes the exchange. A caller that sent no token gets
 * the same result as one JSON body.
 *
 * Refusals travel whole: a refused `tools/call` is the JSON-RPC error
 * `refusalToRpcError` describes — code `-32603`, `data` = the refusal with its
 * fields and its `hint` (claim URL, approval URL, allowed resources…). MCP
 * clients hand the model `error.message` alone, so the message carries the
 * code and the hint, `request_url` included.
 *
 * Nothing here imports `next`; `src/app/mcp/**` are one-line adapters.
 */
import {
  createMcpHandler,
  DEFAULT_MAX_REQUEST_BODY_SIZE,
  isLegacyRequest,
  legacyStatelessFallback,
  ProtocolError,
  readRequestBody,
  Server,
  WebStandardStreamableHTTPServerTransport,
  type AuthInfo,
  type CallToolResult,
  type LegacyHttpHandler,
  type ListToolsResult,
  type McpHttpHandler,
  type ServerContext,
} from '@modelcontextprotocol/server';
import {
  AUTH_REQUIRED_HTTP_STATUS,
  callAuditBase,
  type AuditWriter,
  checkMissionActive,
  refusalToRpcError,
  rpcError,
  splitAccountArgument,
  splitConfirmCreate,
  type CallPipeline,
  type CallRequest,
  type ClientOrigin,
  type MissionContext,
  type Refusal,
} from '@vaubaan/gateway-core';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import type { JsonRpcError } from '@vaubaan/shared';

import type { BuildInfo } from '../compose/root';
import type { AnsweredCall } from '../accounts/discovery-after-call';
import { budgetMissionOf, type MissionLogService } from '../budget';
import type { Logger } from '../logging';
import type { PluginCallGate } from '../plugins/call-gate';
import { maskedToken } from '../missions';
import { systemClock, type Clock } from '../store/clock';
import { CATALOG_ARGS_REFUSED, catalogArgsValid, catalogResult, catalogTool } from './catalog-tool';
import { isDenial, MissionAdmission, type Admitted, type MissionAdmissionDeps } from './admission';
import { readAgentLabel } from './request-meta';
import { buildCatalog, callableTools, type GitRemoteView } from './tools';
import { isRecord } from '@vaubaan/shared';

/** Name the door announces to MCP clients. */
export const MCP_SERVER_INFO_NAME = 'vaubaan-gateway';
/** JSON-RPC code of the surface rate limit (next to `AUTH_REQUIRED_RPC_CODE`). */
export const SURFACE_RATE_LIMITED_RPC_CODE = -32002;
/** JSON-RPC code of a structural rejection: the call cannot be placed (unknown tool, arguments). */
export const CALL_REJECTED_RPC_CODE = -32602;

const HTTP_FORBIDDEN = 403;
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const MS_PER_SECOND = 1000;
/** Key under which the request scope rides `AuthInfo.extra` to the per-request server. */
const SCOPE_KEY = 'vaubaan';
const TOOLS_CALL_METHOD = 'tools/call';
const PROGRESS_NOTIFICATION = 'notifications/progress';

/**
 * A tool the gateway answers itself, by exact name before the registry
 * (`vaubaan__how_to_connect_account`, `vaubaan__request`): no plugin,
 * no decision stage, one audit entry carrying the arguments' fingerprint only.
 */
export interface HostTool {
  readonly declaration: ListToolsResult['tools'][number];
  /** Whether `tools/list` and the catalog show it to this mission; absent: always. */
  readonly listedFor?: (ctx: MissionContext) => boolean;
  /** Reads the arguments with its own strict schema; an error result is audited `refused`. */
  readonly run: (ctx: MissionContext, args: unknown, call: HostToolCall) => Promise<CallToolResult>;
}

/** What a host tool may use of its call: the caller's signal, and progress when asked. */
export interface HostToolCall {
  /** Aborts when the caller goes away. */
  readonly signal: AbortSignal;
  /** One `notifications/progress` to a caller that sent a `progressToken`; absent otherwise. */
  readonly progress?: (message: string) => Promise<void>;
}

export interface ExecutionDoorDeps extends MissionAdmissionDeps {
  /** Where the host tools' calls are audited. */
  readonly hostToolAudit?: AuditWriter;
  readonly hostTools?: readonly HostTool[];
  readonly registry: PluginRegistry;
  readonly budget: Pick<MissionLogService, 'stateOf'>;
  readonly pipeline: CallPipeline;
  /**
   * Told of every allowed call once the door has its answer, before the answer
   * leaves, and awaited: a call that created a resource records it on the
   * account and in the mission — local writes only — (ADR
   * created-resources-join-the-mission), then schedules the account's
   * discovery off the request path (ADR created-resources-join-the-mission).
   * Must never wait on a service. Absent: nothing follows a call.
   */
  readonly afterCall?: (ctx: MissionContext, call: AnsweredCall) => void | Promise<void>;
  readonly logger: Logger;
  readonly build: BuildInfo;
  readonly clock?: Clock;
  /** Where the catalog says the git remote of each repository is; absent: no git remote. */
  readonly gitRemote?: GitRemoteView;
  /**
   * Holds the call's service from its first stage to what follows it, so a swap of the
   * plugin's version never falls inside a call (`plugins/call-gate.ts`); absent: nothing held.
   */
  readonly callGate?: PluginCallGate;
  /**
   * The mission's instruction block for its agent (spec §4.4): the short form the MCP
   * handshake hands over, and the whole text the catalog carries. Absent: neither.
   */
  readonly instructionsOf?: (
    mission: Admitted['mission'],
    tokenPrefix: string,
  ) => Promise<{ readonly short: string; readonly full: string }>;
}

/** What one authenticated request carries to the handlers. */
interface RequestScope {
  readonly ctx: MissionContext;
  /** The short instructions, on a request that may be the handshake; absent on a call. */
  readonly instructions?: string;
  readonly headers: Headers;
  readonly client: ClientOrigin;
}

export class ExecutionDoor {
  /** The admission of a mission key; the git door is handed this same instance. */
  readonly admission: MissionAdmission;
  private readonly clock: Clock;
  private readonly modern: McpHttpHandler;
  /** 2025-era calls that asked for progress: the SDK's stateless leg, answering in SSE. */
  private readonly legacyStream: LegacyHttpHandler;
  /** The host tools handed in, then the catalog tool the door answers itself. */
  private readonly hostTools: readonly HostTool[];

  constructor(private readonly deps: ExecutionDoorDeps) {
    this.clock = deps.clock ?? systemClock;
    this.admission = new MissionAdmission(deps);
    this.hostTools = [
      ...(deps.hostTools ?? []),
      {
        declaration: catalogTool,
        run: async (ctx, args) =>
          catalogArgsValid(args)
            ? catalogResult(await this.catalogOf(ctx, this.admission.missionOf(ctx)))
            : CATALOG_ARGS_REFUSED,
      },
    ];
    // 2026-07-28 traffic. The handler holds nothing between requests; the factory
    // builds one server per request around the scope the door authenticated.
    const onerror = (error: Error): void =>
      deps.logger.debug('mcp request rejected', { error: error.message });
    this.modern = createMcpHandler(({ authInfo }) => this.buildServer(scopeOf(authInfo)), {
      legacy: 'reject',
      responseMode: 'auto',
      onerror,
    });
    this.legacyStream = legacyStatelessFallback(
      ({ authInfo }) => this.buildServer(scopeOf(authInfo)),
      onerror,
    );
  }

  /** `/mcp` — every HTTP method the route exports lands here. */
  async handleMcp(request: Request): Promise<Response> {
    const gate = await this.admit(request);
    if (gate instanceof Response) return gate;
    const read = await readBodyOnce(request);
    if (read instanceof Response) return read;
    const { forward, parsed } = read;
    // The handshake hands the agent its instructions (spec §4.4). A call or a listing
    // answers none: the block is not built for them.
    const instructions =
      this.deps.instructionsOf && mayBeHandshake(forward.method, parsed)
        ? (await this.deps.instructionsOf(gate.mission, gate.ctx.token.prefix)).short
        : undefined;
    const scope: RequestScope = {
      ctx: gate.ctx,
      headers: request.headers,
      client: gate.client,
      ...(instructions ? { instructions } : {}),
    };
    const authInfo: AuthInfo = {
      // The SDK wants a token string; it gets the masked prefix, never the bearer.
      token: maskedToken(scope.ctx.token.prefix),
      clientId: scope.ctx.mission.id,
      scopes: [],
      extra: { [SCOPE_KEY]: scope },
    };
    if (await isLegacyRequest(forward, parsed)) {
      return this.serveLegacy(forward, parsed, scope, authInfo);
    }
    return this.modern.fetch(forward, { authInfo, ...parsedBodyOf(parsed) });
  }

  /** `GET /mcp/catalog` — spec §4.1 "Catalog". */
  async handleCatalog(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return json(
        HTTP_METHOD_NOT_ALLOWED,
        rpcError(null, -32600, 'the catalog is read with GET.'),
        { Allow: 'GET' },
      );
    }
    const gate = await this.admit(request);
    if (gate instanceof Response) return gate;
    const inactive = checkMissionActive(gate.ctx);
    if (inactive) return json(HTTP_FORBIDDEN, refusalToRpcError(null, inactive));
    return json(200, await this.catalogOf(gate.ctx, gate.mission));
  }

  /**
   * The catalog of the mission a key opens: what the endpoint answers and the catalog
   * tool returns, one content for both (spec §4.1 "Catalog").
   */
  private async catalogOf(
    ctx: MissionContext,
    mission: Admitted['mission'],
  ): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const state = await this.deps.budget.stateOf(budgetMissionOf(mission), now);
    const creator = await this.deps.store.users.getById(mission.creatorUserId);
    const catalog = buildCatalog(
      ctx,
      this.deps.registry,
      state,
      { creator: creator?.email ?? null },
      this.deps.gitRemote ?? null,
    );
    const hostTools = this.hostToolsFor(ctx).map((tool) => tool.declaration);
    // The whole instruction block the handshake's short form is cut from (spec §4.4).
    const instructions = this.deps.instructionsOf
      ? { instructions: (await this.deps.instructionsOf(mission, ctx.token.prefix)).full }
      : {};
    return {
      ...catalog,
      ...instructions,
      tools: [
        ...catalog.tools,
        ...hostTools.map((tool) => ({
          name: tool.name,
          service: 'vaubaan',
          description: tool.description ?? '',
          callable: true,
        })),
      ],
      callable_tools: [...catalog.callable_tools, ...hostTools.map((tool) => tool.name)],
    };
  }

  /** The host tools this mission is shown. */
  private hostToolsFor(ctx: MissionContext): readonly HostTool[] {
    return this.hostTools.filter((tool) => tool.listedFor?.(ctx) ?? true);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Admission: origin, bearer, surface rate limit (shared with the other door)
  // ───────────────────────────────────────────────────────────────────────────

  private async admit(request: Request): Promise<Admitted | Response> {
    const outcome = await this.admission.admit(request, request.headers.get('authorization'));
    if (!isDenial(outcome)) return outcome;
    switch (outcome.denial) {
      case 'cross-origin':
        return json(
          HTTP_FORBIDDEN,
          rpcError(null, -32600, 'cross-origin requests are not accepted on this endpoint.'),
        );
      case 'rate-limited':
        return tooManyRequests(outcome.retryAfterMs);
      case 'unauthenticated': {
        // `reason` is set only for a token whose secret was proven: the caller
        // learns nothing they could not have learnt while the token worked.
        const err = outcome.error;
        const data = err.reason ? { reason: err.reason } : undefined;
        return json(AUTH_REQUIRED_HTTP_STATUS, rpcError(null, err.code, err.message, data), {
          'WWW-Authenticate': `Bearer realm="${MCP_SERVER_INFO_NAME}"`,
        });
      }
      case 'refused':
        return json(HTTP_FORBIDDEN, refusalToRpcError(null, outcome.refusal));
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // MCP serving
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * 2025-era clients: one stateless exchange, answered as plain JSON — unless
   * the call asked for progress, in which case the answer is the call's event
   * stream (progress notifications, then the result).
   */
  private async serveLegacy(
    request: Request,
    parsed: unknown,
    scope: RequestScope,
    authInfo: AuthInfo,
  ): Promise<Response> {
    if (request.method !== 'POST') {
      // Stateless: there is no session to stream (GET) or to end (DELETE).
      return json(HTTP_METHOD_NOT_ALLOWED, rpcError(null, -32000, 'Method not allowed.'), {
        Allow: 'POST',
      });
    }
    if (asksForProgress(parsed)) {
      return this.legacyStream(request, { authInfo, ...parsedBodyOf(parsed) });
    }
    const server = this.buildServer(scope);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request, parsedBodyOf(parsed));
    } finally {
      await server.close();
    }
  }

  private buildServer(scope: RequestScope | undefined): Server {
    if (!scope) throw new Error('execution door: MCP server built without a request scope');
    const { ctx } = scope;
    const server = new Server(
      { name: MCP_SERVER_INFO_NAME, version: this.deps.build.version },
      {
        capabilities: { tools: {} },
        ...(scope.instructions ? { instructions: scope.instructions } : {}),
      },
    );

    server.setRequestHandler('tools/list', async () => {
      const inactive = checkMissionActive(ctx);
      if (inactive) throw refusalError(inactive);
      // Plugin tool declarations are JSON Schema documents (`McpToolDeclaration`);
      // the SDK types the same documents as JSON values.
      return {
        tools: [
          ...callableTools(ctx, this.deps.registry),
          ...this.hostToolsFor(ctx).map((tool) => tool.declaration),
        ] as ListToolsResult['tools'],
      };
    });

    server.setRequestHandler(TOOLS_CALL_METHOD, async (request, { mcpReq }) => {
      const { name, arguments: args, _meta: meta } = request.params;
      const hostTool = this.hostTools.find((tool) => tool.declaration.name === name);
      if (hostTool) {
        const inactive = checkMissionActive(ctx);
        if (inactive) throw refusalError(inactive);
        const entry = callAuditBase(
          ctx,
          {
            tool: name,
            args: args ?? {},
            agent_label: this.agentLabel(scope, meta),
            client: scope.client,
          },
          this.clock.now(),
        );
        let response: CallToolResult;
        try {
          const progress = this.progressSender(mcpReq, ctx);
          response = await hostTool.run(ctx, args ?? {}, {
            signal: mcpReq.signal,
            ...(progress ? { progress } : {}),
          });
        } catch (error) {
          await this.deps.hostToolAudit?.write({ ...entry, refusal_reason: `${name} failed` });
          throw error;
        }
        await this.deps.hostToolAudit?.write({
          ...entry,
          decision: response.isError ? 'refused' : 'allowed',
          refusal_reason: response.isError ? `${name} refused` : null,
        });
        return response;
      }
      const onPart = this.progressForwarder(mcpReq, ctx);
      // One version of the plugin from the first stage to what follows the call.
      const service = this.deps.registry.serviceForTool(name)?.plugin.id ?? null;
      const release =
        service !== null && this.deps.callGate
          ? await this.deps.callGate.enter(service)
          : () => undefined;
      // The account the agent named and its confirmation of a creation outside the mission
      // never reach the plugin (spec §4.1 "Call"); the fingerprint is taken without them.
      const { args: withoutAccount, account } = splitAccountArgument(args ?? {});
      const { args: callArgs, confirmCreate } = splitConfirmCreate(withoutAccount);
      try {
        const outcome = await this.deps.pipeline.execute(ctx, {
          tool: name,
          args: callArgs,
          ...(account !== undefined ? { account } : {}),
          ...(confirmCreate ? { confirm_create: true as const } : {}),
          agent_label: this.agentLabel(scope, meta),
          client: scope.client,
          ...(onPart ? { onPart } : {}),
          signal: mcpReq.signal,
        });
        // Arguments are never logged; the audit entry carries their fingerprint.
        this.deps.logger.info('tools/call', {
          mission_id: ctx.mission.id,
          token_prefix: ctx.token.prefix,
          // The token as the instance names it.
          holder_label: ctx.token.name,
          tool: name,
          outcome: outcome.kind,
          refusal_code: outcome.audit.refusal_code,
          arguments_hash: outcome.audit.arguments_hash,
          agent_label: outcome.audit.agent_label,
        });
        switch (outcome.kind) {
          case 'allowed':
            await this.followCall(ctx, {
              tool: name,
              accountId: outcome.audit.account_id,
              holdingIds: outcome.audit.holding_ids ?? [],
              result: outcome.result,
              args: callArgs,
            });
            // What the plugin returned (`McpToolResult`), forwarded as is.
            return outcome.result as CallToolResult;
          case 'refused':
            throw refusalError(outcome.refusal);
          case 'rejected':
            throw new ProtocolError(
              CALL_REJECTED_RPC_CODE,
              `Vaubaan rejected the call: ${outcome.reason}`,
              { reason: outcome.reason },
            );
          case 'failed':
            if (outcome.refusal) throw refusalError(outcome.refusal);
            // The call was allowed and counted; the service failed. A tool-level
            // error, so the model reads it and can react.
            return {
              isError: true,
              content: [{ type: 'text', text: `Upstream error: ${outcome.error}` }],
            };
        }
      } finally {
        release();
      }
    });
    return server;
  }

  /**
   * Hands an allowed call to `afterCall` (what a creating call made joins the
   * mission, then a discovery is scheduled). What follows a call never changes
   * its answer: a hook that throws or rejects is logged — its class, never the
   * arguments — and the answer leaves as it is.
   */
  private async followCall(ctx: MissionContext, call: AnsweredCall): Promise<void> {
    if (!this.deps.afterCall) return;
    try {
      await this.deps.afterCall(ctx, call);
    } catch (error) {
      this.deps.logger.warn('after-call hook failed', {
        mission_id: ctx.mission.id,
        tool: call.tool,
        account_id: call.accountId,
        error_class: error instanceof Error ? error.name : typeof error,
      });
    }
  }

  /**
   * The label of a call (attribution only). A carrier whose value is not a
   * label is dropped and logged — its reason and length, never its value —
   * and changes nothing else about the call.
   */
  private agentLabel(scope: RequestScope, meta: unknown): string | null {
    const reading = readAgentLabel(scope.headers, meta);
    for (const dropped of reading.dropped) {
      this.deps.logger.info('agent label dropped', {
        mission_id: scope.ctx.mission.id,
        carrier: dropped.carrier,
        reason: dropped.reason,
        length: dropped.length,
      });
    }
    return reading.label;
  }

  /**
   * What turns the parts of a streamed result into progress notifications on
   * the call's event stream; nothing when the caller sent no `progressToken`.
   * `progress` counts the parts; a text part travels as `message`. A
   * notification that cannot be delivered never fails the call: the caller
   * being gone is seen through the call's signal.
   */
  private progressForwarder(
    mcpReq: ServerContext['mcpReq'],
    ctx: MissionContext,
  ): CallRequest['onPart'] {
    const send = this.progressSender(mcpReq, ctx);
    if (!send) return undefined;
    return (part) => send(part.type === 'text' ? part.text : undefined);
  }

  /**
   * One `notifications/progress` per call, numbered, on the call's own stream; `undefined`
   * for a caller that sent no `progressToken`. Never throws: a lost notification is logged.
   */
  private progressSender(
    mcpReq: ServerContext['mcpReq'],
    ctx: MissionContext,
  ): ((message?: string) => Promise<void>) | undefined {
    const progressToken = mcpReq._meta?.progressToken;
    if (progressToken === undefined) return undefined;
    let sent = 0;
    return async (message) => {
      sent += 1;
      try {
        await mcpReq.notify({
          method: PROGRESS_NOTIFICATION,
          params: { progressToken, progress: sent, ...(message !== undefined ? { message } : {}) },
        });
      } catch (err) {
        this.deps.logger.debug('progress notification not delivered', {
          mission_id: ctx.mission.id,
          error: err instanceof Error ? err.name : 'Error',
        });
      }
    };
  }
}

/** The request scope the door put in `AuthInfo.extra` for the per-request server. */
function scopeOf(authInfo: AuthInfo | undefined): RequestScope | undefined {
  return authInfo?.extra?.[SCOPE_KEY] as RequestScope | undefined;
}

/** A POST's body, read once: the request handed on, and its JSON when it parses. */
interface BodyRead {
  /** The same request, its body rebuilt from the bytes read, for whoever reads it next. */
  readonly forward: Request;
  /** The body's JSON; absent when there is none or it does not parse (the SDK refuses it). */
  readonly parsed?: unknown;
}

/**
 * Reads a POST's body once, within the SDK's own bound (`DEFAULT_MAX_REQUEST_BODY_SIZE`),
 * before anything parses it: a declared length over the bound is refused unread, and a
 * stream with no length stops being read once past it. Over the bound: the SDK's own 413.
 * The parsed body goes to the SDK as `parsedBody`, so nothing reads or parses it again;
 * a body that does not parse is handed on as bytes, and the SDK refuses it as it always did.
 */
async function readBodyOnce(request: Request): Promise<BodyRead | Response> {
  if (request.method !== 'POST') return { forward: request };
  let text: string;
  try {
    const read = await readRequestBody(request, DEFAULT_MAX_REQUEST_BODY_SIZE);
    if (read.tooLarge) {
      return json(
        HTTP_PAYLOAD_TOO_LARGE,
        rpcError(
          null,
          -32000,
          `Payload Too Large: Request body must not exceed ${DEFAULT_MAX_REQUEST_BODY_SIZE} bytes`,
        ),
      );
    }
    text = read.text;
  } catch {
    // expected: a broken stream; the SDK's answer to a body it cannot read
    return json(400, rpcError(null, -32700, 'Parse error: the request body could not be read'));
  }
  const forward = new Request(request, { body: text });
  if (text.length === 0) return { forward };
  try {
    return { forward, parsed: JSON.parse(text) as unknown };
  } catch {
    // expected: not JSON; handed on unparsed, the SDK answers its parse error
    return { forward };
  }
}

function parsedBodyOf(parsed: unknown): { parsedBody?: unknown } {
  return parsed === undefined ? {} : { parsedBody: parsed };
}

/**
 * Whether a request may be the MCP handshake: anything but a tool call or a tool listing
 * (the two requests an agent repeats). A body that does not parse is left to the SDK to refuse.
 */
function mayBeHandshake(method: string, body: unknown): boolean {
  if (method !== 'POST') return false;
  return isRecord(body) && body.method !== TOOLS_CALL_METHOD && body.method !== 'tools/list';
}

/**
 * Does this POST carry a single `tools/call` with a `progressToken`? Anything else — a
 * batch, another method, a body that does not parse — is served as JSON.
 */
function asksForProgress(body: unknown): boolean {
  if (!isRecord(body) || body.method !== TOOLS_CALL_METHOD || !isRecord(body.params)) return false;
  const meta = body.params._meta;
  if (!isRecord(meta)) return false;
  return typeof meta.progressToken === 'string' || typeof meta.progressToken === 'number';
}

/** The JSON-RPC error of a refusal, as a throwable the SDK serializes untouched. */
function refusalError(refusal: Refusal): ProtocolError {
  const { error } = refusalToRpcError(null, refusal);
  return new ProtocolError(error.code, error.message, error.data);
}

function tooManyRequests(retryAfterMs: number): Response {
  const seconds = Math.max(1, Math.ceil(retryAfterMs / MS_PER_SECOND));
  return json(
    HTTP_TOO_MANY_REQUESTS,
    rpcError(
      null,
      SURFACE_RATE_LIMITED_RPC_CODE,
      `Too many requests for this mission; retry in ${seconds} s.`,
      { retry_after_seconds: seconds },
    ),
    { 'Retry-After': String(seconds) },
  );
}

function json(
  status: number,
  body: JsonRpcError | object,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}
