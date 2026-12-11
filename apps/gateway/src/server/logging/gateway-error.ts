/**
 * An error whose message the gateway writes itself: never a call's arguments, never a
 * service's answer (ADR provider-error-text-stays-with-the-agent, amendment 2026-12-11).
 * Its log lines carry its stable `code` and its message, redacted like every line; any
 * other error keeps its message withheld. A class joins only when review confirms its
 * messages are the gateway's own words: a plugin's error, an upstream error, or one
 * wrapping either, never does.
 */
export class GatewayError extends Error {
  /** Stable and readable once minified: `<module>.<what>`, kebab-case (`store.rule-broken`). */
  readonly code: string = 'gateway.error';
}

/** Whether a log line may carry this error's message. */
export function isGatewayError(error: unknown): error is GatewayError {
  return error instanceof GatewayError;
}
