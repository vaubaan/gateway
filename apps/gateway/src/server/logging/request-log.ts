/**
 * One log line per HTTP request, read from the spans Next.js opens for each pass of a
 * request, and one per error no handler caught (ADR request-lines-from-nexts-own-spans).
 *
 * The provider is the gateway's own and minimal: a span keeps its attributes and its
 * start, nothing leaves the process. A request the proxy lets through is served in two
 * passes, the proxy's (status 200, a `Middleware.execute` child) then the render (the
 * real status): the proxy's pass is written only when it answered itself (a redirect).
 * No header, cookie, query string or body is read; the logger redacts the whole line.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import {
  context as otelContext,
  ROOT_CONTEXT,
  trace,
  type Attributes,
  type AttributeValue,
  type Context,
  type ContextManager,
  type Span,
  type SpanContext,
  type SpanOptions,
  type SpanStatus,
  type Tracer,
  type TracerProvider,
} from '@opentelemetry/api';

import { errorFields } from './error-fields';
import type { Logger } from './logger';

/** `next.span_type` of the span of one pass of a request, and of the proxy's run. */
export const HANDLE_REQUEST = 'BaseServer.handleRequest';
export const MIDDLEWARE_EXECUTE = 'Middleware.execute';

/** A path in a log line: never its query string, at most this long. */
const PATH_MAX = 512;

/** The path of a request target, without its query string or fragment. */
export function pathOf(target: unknown): string | undefined {
  if (typeof target !== 'string' || target.length === 0) return undefined;
  const path = target.split(/[?#]/, 1)[0] ?? '';
  return path.length > PATH_MAX ? `${path.slice(0, PATH_MAX)}…` : path;
}

/** What a request line says. */
export interface RequestLine {
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly duration_ms: number;
  readonly route?: string;
}

/** A span that keeps its attributes and its start; Next.js reads nothing else of it. */
class RecordingSpan implements Span {
  readonly attributes: Record<string, AttributeValue> = {};
  /** It ran the proxy (a `Middleware.execute` span ended under it). */
  ranProxy = false;
  private readonly context: SpanContext;

  constructor(
    readonly parent: RecordingSpan | undefined,
    readonly startedAt: number,
    private readonly onEnd: (span: RecordingSpan, endedAt: number) => void,
    private readonly now: () => number,
    attributes: Attributes | undefined,
    id: number,
  ) {
    this.context = {
      traceId: id.toString(16).padStart(32, '0'),
      spanId: id.toString(16).padStart(16, '0'),
      traceFlags: 1,
    };
    this.setAttributes(attributes ?? {});
  }

  spanContext(): SpanContext {
    return this.context;
  }
  setAttribute(key: string, value: AttributeValue): this {
    this.attributes[key] = value;
    return this;
  }
  setAttributes(attributes: Attributes): this {
    for (const [key, value] of Object.entries(attributes)) {
      if (value !== undefined) this.attributes[key] = value;
    }
    return this;
  }
  addEvent(): this {
    return this;
  }
  addLink(): this {
    return this;
  }
  addLinks(): this {
    return this;
  }
  setStatus(_status: SpanStatus): this {
    return this;
  }
  updateName(): this {
    return this;
  }
  end(): void {
    this.onEnd(this, this.now());
  }
  isRecording(): boolean {
    return true;
  }
  recordException(): void {
    // Errors are written by `onRequestError`, with what a log line may say of them.
  }
}

/** The line of a request pass that ended, or `null` when it is not one to write. */
export function requestLineOf(
  attributes: Readonly<Record<string, AttributeValue>>,
  ranProxy: boolean,
  durationMs: number,
): RequestLine | null {
  if (attributes['next.span_type'] !== HANDLE_REQUEST) return null;
  const status = attributes['http.status_code'];
  const method = attributes['http.method'];
  const path = pathOf(attributes['http.target']);
  if (typeof status !== 'number' || typeof method !== 'string' || path === undefined) return null;
  // The proxy let the request through: its render pass writes the line.
  if (ranProxy && status === 200) return null;
  const route = attributes['next.route'];
  return {
    method,
    path,
    status,
    duration_ms: Math.round(durationMs),
    ...(typeof route === 'string' ? { route } : {}),
  };
}

/** The provider and the context manager that turn Next.js's spans into request lines. */
export function createRequestLog(
  logger: Logger,
  now: () => number = () => performance.now(),
): { readonly provider: TracerProvider; readonly contextManager: ContextManager } {
  let ids = 0;
  const onEnd = (span: RecordingSpan, endedAt: number): void => {
    if (span.attributes['next.span_type'] === MIDDLEWARE_EXECUTE && span.parent) {
      span.parent.ranProxy = true;
      return;
    }
    const line = requestLineOf(span.attributes, span.ranProxy, endedAt - span.startedAt);
    if (!line) return;
    if (line.status >= 500) logger.warn('request', { ...line });
    else logger.info('request', { ...line });
  };
  const startSpan = (_name: string, options: SpanOptions = {}, ctx?: Context): Span => {
    const parent = trace.getSpan(ctx ?? otelContext.active());
    ids += 1;
    return new RecordingSpan(
      parent instanceof RecordingSpan ? parent : undefined,
      now(),
      onEnd,
      now,
      options.attributes,
      ids,
    );
  };
  const tracer: Tracer = {
    startSpan,
    startActiveSpan<F extends (span: Span) => unknown>(name: string, ...rest: unknown[]) {
      const fn = rest.pop() as F;
      const options = (rest[0] as SpanOptions | undefined) ?? {};
      const ctx = (rest[1] as Context | undefined) ?? otelContext.active();
      const span = startSpan(name, options, ctx);
      return otelContext.with(trace.setSpan(ctx, span), () => fn(span)) as ReturnType<F>;
    },
  };
  const storage = new AsyncLocalStorage<Context>();
  const contextManager: ContextManager = {
    active: () => storage.getStore() ?? ROOT_CONTEXT,
    with: (ctx, fn, thisArg, ...args) => storage.run(ctx, () => fn.call(thisArg, ...args)),
    bind: <T>(ctx: Context, target: T): T =>
      typeof target === 'function'
        ? (((...args: unknown[]) =>
            storage.run(ctx, () => (target as (...a: unknown[]) => unknown)(...args))) as T)
        : target,
    enable() {
      return this;
    },
    disable() {
      storage.disable();
      return this;
    },
  };
  return { provider: { getTracer: () => tracer }, contextManager };
}

/** Registers the request log as the process's OpenTelemetry provider. Once per process. */
export function installRequestLog(logger: Logger): void {
  const { provider, contextManager } = createRequestLog(logger);
  otelContext.setGlobalContextManager(contextManager);
  trace.setGlobalTracerProvider(provider);
}

/** What `onRequestError` of Next.js hands over of the request and of where it failed. */
export interface FailedRequest {
  readonly method?: string;
  readonly path?: string;
}
export interface FailedAt {
  readonly routePath?: string;
  readonly routeType?: string;
}

/** The line of an error no handler caught: the request, where, and what may be said of the error. */
export function logUncaughtError(
  logger: Logger,
  error: unknown,
  request: FailedRequest,
  at: FailedAt,
): void {
  logger.error('request failed', {
    ...(request.method !== undefined ? { method: request.method } : {}),
    ...(pathOf(request.path) !== undefined ? { path: pathOf(request.path) } : {}),
    ...(at.routePath !== undefined ? { route: at.routePath } : {}),
    ...(at.routeType !== undefined ? { route_type: at.routeType } : {}),
    ...errorFields(error),
  });
}
