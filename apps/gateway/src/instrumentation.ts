/**
 * Next.js instrumentation hook: runs once when the server starts, before it
 * serves a request. Builds the composition root (fail-fast on configuration
 * errors) on the Node runtime only; `next build` also evaluates this file,
 * hence the phase guard. Then Next's own `console.error` / `console.warn` go
 * through the redactor, error messages withheld (`server/logging/console-guard.ts`),
 * and each request it serves writes one log line (`server/logging/request-log.ts`).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  const { bootOrExit, guardFrameworkLogging } = await import('./server/compose/boot');
  await bootOrExit();
  await guardFrameworkLogging();
}

/**
 * Next.js calls this for an error no route handler, page or proxy caught: one log line
 * with the request's method and path, never its headers or body, and what a log line may
 * say of the error (ADR request-lines-from-nexts-own-spans).
 */
export async function onRequestError(
  error: unknown,
  request: { readonly path: string; readonly method: string },
  context: { readonly routePath?: string; readonly routeType?: string },
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { logRequestError } = await import('./server/compose/boot');
  await logRequestError(
    error,
    { method: request.method, path: request.path },
    {
      ...(context.routePath !== undefined ? { routePath: context.routePath } : {}),
      ...(context.routeType !== undefined ? { routeType: context.routeType } : {}),
    },
  );
}
