/**
 * The request log over the spans Next.js 16.5 opens, in the order measured on its
 * production server (ADR request-lines-from-nexts-own-spans): a request the proxy lets
 * through is a proxy pass (status 200, a `Middleware.execute` child), then a render pass.
 */
import { context, trace, type Span, type SpanOptions, type Tracer } from '@opentelemetry/api';
import { afterEach, describe, expect, it } from 'vitest';

import { RuleBrokenError } from '../store/errors';

import { createLogger, type LogFields } from './logger';
import { createRedactor } from './redact';
import {
  createRequestLog,
  HANDLE_REQUEST,
  logUncaughtError,
  MIDDLEWARE_EXECUTE,
  pathOf,
} from './request-log';

const SECRET = 'configured-secret-value-0123456789';

interface Written {
  readonly level: string;
  readonly fields: LogFields;
}

function rig() {
  const lines: Written[] = [];
  const logger = createLogger({
    level: 'debug',
    redact: createRedactor([SECRET]),
    write: (level, line) => lines.push({ level, fields: JSON.parse(line) as LogFields }),
  });
  let clock = 0;
  const { provider, contextManager } = createRequestLog(logger, () => clock);
  contextManager.enable();
  context.setGlobalContextManager(contextManager);
  const tracer: Tracer = provider.getTracer('next.js');
  const advance = (ms: number) => {
    clock += ms;
  };
  return { lines, tracer, advance };
}

/** One pass of a request as Next.js runs it: `BaseServer.handleRequest`, active while it runs. */
function pass(
  tracer: Tracer,
  target: string,
  method: string,
  run: (span: Span) => void,
  finish: Record<string, string | number | boolean>,
): void {
  const options: SpanOptions = {
    attributes: { 'next.span_type': HANDLE_REQUEST, 'http.method': method, 'http.target': target },
  };
  tracer.startActiveSpan(method, options, (span: Span) => {
    run(span);
    span.setAttributes(finish);
    span.end();
  });
}

/** The proxy's run inside a pass. */
function proxyRun(tracer: Tracer): void {
  tracer.startActiveSpan(
    'middleware GET',
    { attributes: { 'next.span_type': MIDDLEWARE_EXECUTE } },
    (span: Span) => span.end(),
  );
}

describe('request log: one line per request, from the spans Next.js opens', () => {
  afterEach(() => {
    context.disable();
  });

  it('writes the render pass of a request the proxy let through, and not the proxy pass', () => {
    const { lines, tracer, advance } = rig();
    pass(tracer, '/api/missions/m1/edit?x=1', 'POST', () => proxyRun(tracer), {
      'http.status_code': 200,
    });
    pass(tracer, '/api/missions/m1/edit?x=1', 'POST', () => advance(42), {
      'http.status_code': 422,
      'next.route': '/api/missions/[id]/edit',
    });

    expect(lines).toEqual([
      {
        level: 'info',
        fields: {
          method: 'POST',
          path: '/api/missions/m1/edit',
          status: 422,
          duration_ms: 42,
          route: '/api/missions/[id]/edit',
          time: expect.any(String) as unknown,
          level: 'info',
          msg: 'request',
        },
      },
    ]);
  });

  it('writes the proxy pass when the proxy answered itself (a redirect)', () => {
    const { lines, tracer } = rig();
    pass(tracer, '/missions', 'GET', () => proxyRun(tracer), { 'http.status_code': 307 });
    expect(lines.map((l) => l.fields.status)).toEqual([307]);
  });

  it('writes a request the proxy does not run on (the git remote) from its one pass', () => {
    const { lines, tracer } = rig();
    pass(tracer, '/git/github/acme/app.git/info/refs?service=git-upload-pack', 'GET', () => 0, {
      'http.status_code': 200,
    });
    expect(lines.map((l) => l.fields.path)).toEqual(['/git/github/acme/app.git/info/refs']);
  });

  it('writes a 5xx as a warning, and no other span of the request', () => {
    const { lines, tracer } = rig();
    pass(
      tracer,
      '/api/missions/m1/edit',
      'POST',
      () =>
        tracer.startActiveSpan('render', (s: Span) => {
          s.end();
        }),
      { 'http.status_code': 500 },
    );
    expect(lines.map((l) => [l.level, l.fields.status])).toEqual([['warn', 500]]);
  });

  it('never carries a query string, a header, a cookie or a body', () => {
    const { lines, tracer } = rig();
    pass(tracer, `/auth/callback/google?code=${SECRET}&state=s`, 'GET', () => 0, {
      'http.status_code': 302,
    });
    const text = JSON.stringify(lines);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('code=');
    expect(Object.keys(lines[0]?.fields ?? {}).sort()).toEqual(
      ['duration_ms', 'level', 'method', 'msg', 'path', 'status', 'time'].sort(),
    );
  });

  it('cuts a path at its query string or fragment, and a very long one', () => {
    expect(pathOf('/a/b?c=d#e')).toBe('/a/b');
    expect(pathOf('/a#e')).toBe('/a');
    expect(pathOf('')).toBeUndefined();
    expect(pathOf(`/${'x'.repeat(600)}`)).toHaveLength(513);
  });

  it('keeps the active span of the context it runs in, as Next.js reads it', () => {
    const { tracer } = rig();
    tracer.startActiveSpan('outer', (outer: Span) => {
      expect(trace.getActiveSpan()).toBe(outer);
      outer.end();
    });
  });
});

describe('request log: an error no handler caught', () => {
  const capture = () => {
    const lines: Written[] = [];
    const logger = createLogger({
      level: 'info',
      redact: createRedactor([SECRET]),
      write: (level, line) => lines.push({ level, fields: JSON.parse(line) as LogFields }),
    });
    return { lines, logger };
  };

  it("writes the gateway's own error with its code and its message, redacted", () => {
    const { lines, logger } = capture();
    const error = new RuleBrokenError('acct-1', `you cannot mix api and ${SECRET}`, []);
    logUncaughtError(
      logger,
      error,
      { method: 'POST', path: '/api/missions/m1/edit?x=1' },
      { routePath: '/api/missions/[id]/edit', routeType: 'route' },
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe('error');
    expect(lines[0]?.fields).toMatchObject({
      msg: 'request failed',
      method: 'POST',
      path: '/api/missions/m1/edit',
      route: '/api/missions/[id]/edit',
      route_type: 'route',
      error_code: 'store.rule-broken',
      error_message: 'account acct-1: you cannot mix api and [redacted]',
    });
    expect((lines[0]?.fields.stack_frames as string[]).length).toBeGreaterThan(0);
  });

  it('withholds the message of any other error, and keeps a Node or SQLite code', () => {
    const { lines, logger } = capture();
    const upstream = Object.assign(new Error(`the service answered ${SECRET}`), {
      code: 'ECONNRESET',
    });
    logUncaughtError(logger, upstream, { method: 'GET', path: '/accounts' }, {});
    expect(lines[0]?.fields).toMatchObject({ error_class: 'Error', error_code: 'ECONNRESET' });
    expect(lines[0]?.fields).not.toHaveProperty('error_message');
    expect(JSON.stringify(lines)).not.toContain('the service answered');
  });

  it('keeps no code that could quote anything', () => {
    const { lines, logger } = capture();
    const odd = Object.assign(new Error('x'), { code: 'Bearer abc def' });
    logUncaughtError(logger, odd, {}, {});
    expect(lines[0]?.fields).not.toHaveProperty('error_code');
  });
});

describe('request log: the proxy only lets a request through or redirects it', () => {
  it('builds no other response, so a proxy pass at 200 is always followed by its render pass', async () => {
    const { readFile } = await import('node:fs/promises');
    const source = await readFile(new URL('../../proxy.ts', import.meta.url), 'utf8');
    const responses = [...source.matchAll(/NextResponse\.(\w+)\(/g)].map((m) => m[1]);
    expect(responses.length).toBeGreaterThan(0);
    expect(new Set(responses)).toEqual(new Set(['redirect', 'next']));
    expect(source).not.toMatch(/new (Next)?Response\(/);
  });
});
