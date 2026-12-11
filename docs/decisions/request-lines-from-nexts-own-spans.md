---
title: One log line per request, read from the spans Next.js already opens, through a minimal OpenTelemetry provider of the gateway's own
status: accepted
date: 2026-12-11
---

# One log line per request, read from the spans Next.js already opens

## Context

The dogfood answered 500 on every edit of a mission and its log held no line about the request:
Next.js prints an error it did not expect through `console.error`, which the console guard reduces
to a class and frames, and the gateway logged no request at all. Next.js exposes no hook with a
request's status and duration; it does open an OpenTelemetry server span for each pass of a
request (`BaseServer.handleRequest`) as soon as a tracer provider is registered.

## Decision

`register()` (`instrumentation.ts`) installs the gateway's own minimal tracer provider and context
manager on `@opentelemetry/api` (`server/logging/request-log.ts`). Its spans keep their attributes
only; when a `BaseServer.handleRequest` span ends, one JSON line goes through the gateway's logger:
method, path without its query string, status, duration, the route when Next.js named it. A request
the proxy lets through is served in two passes (measured on 16.5.0): the proxy's pass, which ends at
status 200 with a `Middleware.execute` child, then the render pass with the real status. The proxy's
pass is written only when it answered itself (a redirect). An error no handler caught is written by
`onRequestError`, with the request's method and path and the error's fields (amendment 2026-12-11
of [provider-error-text-stays-with-the-agent](provider-error-text-stays-with-the-agent.md)). No
header, cookie, query string or body is read; the line is redacted like every other.

## Consequences

- One dependency, `@opentelemetry/api`, pinned at the version Next.js compiles in, so both load the
  same global provider. No exporter, no sampling, no span leaves the process.
- A proxy that answers a 200 itself would lose its line: `proxy.ts` only continues or redirects, and
  the request-log test pins that.
- The health check writes a line too, as every request does.

## Rejected alternatives

### The OpenTelemetry SDK (`sdk-trace-base`, `context-async-hooks`)

Two more dependencies and an exporter pipeline, to keep only attributes and a duration.

### A listener on the HTTP server's `request` event

Exact, but reaches into the server Next.js builds (`server.js` of the standalone output): nothing
there is a contract.

### A wrapper around each route handler

Misses pages, static files and the 404s Next.js answers itself.
