/**
 * What a log line may say about an unexpected error: its class and where it was
 * thrown — never its message, which can quote a call's arguments or a service's
 * answer (and so a credential the service echoed). An error the gateway words itself
 * (`GatewayError`) also gives its stable code and its message (ADR
 * provider-error-text-stays-with-the-agent, amendment 2026-12-11); another error, a safe
 * code it carries (a Node or SQLite code).
 */
import { upstreamErrorClassName } from '@vaubaan/gateway-core';

import { isGatewayError } from './gateway-error';

const STACK_FRAMES_LOGGED = 12;

/** The `at …` lines of an error's stack — where it was thrown, without its message. */
export function stackFramesOf(error: unknown): string[] {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return [];
  return error.stack
    .split('\n')
    .map((frame) => frame.trim())
    .filter((frame) => frame.startsWith('at '))
    .slice(0, STACK_FRAMES_LOGGED);
}

/** A code an error carries that says nothing of a call or a service: `ECONNRESET`, `SQLITE_BUSY`. */
const SAFE_CODE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

/** The code a log line may give of an error, if any. */
export function errorCodeOf(error: unknown): string | undefined {
  if (isGatewayError(error)) return error.code;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && SAFE_CODE.test(code) ? code : undefined;
}

/** What a log line says about an error nobody foresaw: class, code, frames; the message when the gateway wrote it. */
export function errorFields(error: unknown): {
  readonly error_class: string;
  readonly error_code?: string;
  readonly error_message?: string;
  readonly stack_frames: string[];
} {
  const code = errorCodeOf(error);
  return {
    error_class: upstreamErrorClassName(error),
    ...(code !== undefined ? { error_code: code } : {}),
    ...(isGatewayError(error) ? { error_message: error.message } : {}),
    stack_frames: stackFramesOf(error),
  };
}
