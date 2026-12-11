---
title: Logs
tracks:
  - apps/gateway/src/server/logging/
  - apps/gateway/src/instrumentation.ts
  - apps/gateway/src/server/compose/boot.ts
  - apps/gateway/src/proxy.ts
last_reviewed: 2026-12-11
---

# Logs — handbook

What the gateway writes on stdout and stderr, one JSON object per line, and what it never
writes. ADRs: [provider-error-text-stays-with-the-agent](../decisions/provider-error-text-stays-with-the-agent.md)
(amendment 2026-12-11), [request-lines-from-nexts-own-spans](../decisions/request-lines-from-nexts-own-spans.md).
Spec: [vaubaan-gateway](../spec/vaubaan-gateway.md) §6 "No secret in logs".

## Start here

- [`logging/logger.ts`](../../apps/gateway/src/server/logging/logger.ts) — `createLogger`: the whole line goes through the redactor (every configured secret), `error` on stderr; `log.level` sets the threshold.
- [`logging/request-log.ts`](../../apps/gateway/src/server/logging/request-log.ts) — the request lines (`component: http`, `msg: request`: method, path, status, `duration_ms`, route) and the line of an error no handler caught (`msg: request failed`).
- [`logging/error-fields.ts`](../../apps/gateway/src/server/logging/error-fields.ts) — what any log line may say of an error: `error_class`, `error_code`, `stack_frames`, and `error_message` only for a `GatewayError`.
- [`logging/console-guard.ts`](../../apps/gateway/src/server/logging/console-guard.ts) — what Next.js prints itself (`console.error`/`warn`), redacted, messages withheld but the gateway's own.
- [`instrumentation.ts`](../../apps/gateway/src/instrumentation.ts) — `register()` boots, then `guardFrameworkLogging` installs the guard and the request log; `onRequestError` writes the failed request.

## Invariants

- **A message is logged only when the gateway wrote it.** `GatewayError` (`logging/gateway-error.ts`) is the mark: the store's errors, `BudgetInvariantError`, `ConfigError`. Each carries a stable `code` (`store.rule-broken`, `budget.invariant`, `config.invalid`…), readable where the production build minifies class names (`mE` in a stack). A class joins only when its messages never quote a call's arguments nor a service's answer; any other error is its class, a safe code (a Node or SQLite one), its frames.
- **A request line reads attributes only**: method, the target cut at `?` or `#`, the status, the route Next.js matched. No header, cookie, query string or body is ever read, so none can reach a line.
- **One line per request.** Next.js 16.5 serves a request the proxy lets through in two passes, each a `BaseServer.handleRequest` span: the proxy's (status 200, a `Middleware.execute` child), then the render. The proxy's pass is written only when it answered itself (a redirect). **Trap:** a `proxy.ts` that answers a 200 itself would lose its line; `request-log.test.ts` reads `proxy.ts` and pins that it only calls `NextResponse.next` or `NextResponse.redirect`. A Next.js upgrade may change the passes: run a production build and count the lines (procedure below).
- **The tracer is the gateway's own** (no SDK, no exporter): `@opentelemetry/api` is pinned at the version Next.js compiles in (1.10.0), so both register on the same global. Nothing leaves the process.

## Procedure — check the request lines after a Next.js upgrade

1. `npx next build` in `apps/gateway`, then start `.next/standalone/apps/gateway/server.js` with a test environment (`validEnv` of `tests/support/config/testing.ts`, an `https` public URL, `VAUBAAN_ACCEPT_SHARED_ADDRESS_WINDOWS=true`).
2. `curl` a page, an API route with a query string, a path that 404s and a `/git/` path.
3. Expect exactly one `"component":"http"` line per request, with the render's status and no query string.
