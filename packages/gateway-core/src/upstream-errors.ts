/**
 * The errors an `UpstreamStage` throws when the forward fails, and what the audit and
 * the caller each read of them (split out of `pipeline.ts`).
 */

import { brandError, hasErrorBrand } from '@vaubaan/shared';
import { isRefusal, type Refusal } from './errors.ts';

/**
 * Thrown by an `UpstreamStage` when the call was allowed and counted, but the
 * account turned out to be unusable while forwarding: the service
 * rejected the credential and the refresh failed, or the account was
 * revoked between the decision and the forward. The pipeline keeps the audit
 * entry `decision: 'allowed'` with `upstream_error` (the budget decision
 * stands, the credit is not refunded — ADR atomic-budget-accounting) and
 * returns the refusal on the `failed` outcome so the door answers
 * `account-unavailable` instead of an opaque service error.
 */
export class UpstreamRefusalError extends Error {
  constructor(
    readonly refusal: Refusal,
    message?: string,
  ) {
    super(message ?? refusal.hint);
    this.name = 'UpstreamRefusalError';
    brandError(this, 'UpstreamRefusalError');
  }
}

/**
 * Whether `x` is an `UpstreamRefusalError`. The class is the host's own, but
 * the host recognises its errors by their brand everywhere, never by
 * `instanceof` (ADR plugins-bundled-or-pinned-by-the-operator; the lint rule
 * makes no exception).
 */
export function isUpstreamRefusalError(x: unknown): x is UpstreamRefusalError {
  return hasErrorBrand(x, 'UpstreamRefusalError') && isRefusal(x['refusal']);
}

/** Upper bound of what `upstream_error` stores for one call. */
export const UPSTREAM_ERROR_SUMMARY_MAX_LENGTH = 200;

const ERROR_CLASS_NAME_SHAPE = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
const ANONYMOUS_ERROR_CLASS = 'Error';

/**
 * The class name of a thrown value, for an audit summary. Only an
 * identifier-shaped name is returned: an error whose `name` was set to free
 * text (or a value that is not an error) reads `Error`.
 */
export function upstreamErrorClassName(thrown: unknown): string {
  if (!(thrown instanceof Error)) return ANONYMOUS_ERROR_CLASS;
  return ERROR_CLASS_NAME_SHAPE.test(thrown.name) ? thrown.name : ANONYMOUS_ERROR_CLASS;
}

/**
 * Thrown by an `UpstreamStage` when the call was allowed and counted and the
 * service call failed. It separates what the two readers of the failure get:
 *
 * - `summary` is written to the immutable audit (`upstream_error`). The stage
 *   builds it from what the host knows — the service id, the HTTP status,
 *   the error's class name — and never from the service's text, which can
 *   echo the call's arguments. The pipeline bounds its length.
 * - `detail` is the service's own message. It goes to the caller of the
 *   tool, which knows its own arguments, on the `failed` outcome, and is
 *   stored nowhere.
 */
export class UpstreamFailureError extends Error {
  readonly summary: string;
  readonly detail: string;
  /** HTTP status of the service's answer, when the failure carries one. */
  readonly status: number | null;

  constructor(input: {
    readonly summary: string;
    readonly detail: string;
    readonly status: number | null;
    readonly cause?: unknown;
  }) {
    super(input.detail, { cause: input.cause });
    this.name = 'UpstreamFailureError';
    this.summary = input.summary;
    this.detail = input.detail;
    this.status = input.status;
    brandError(this, 'UpstreamFailureError');
  }
}

/** Whether `x` is an `UpstreamFailureError`, by its brand (see `isUpstreamRefusalError`). */
export function isUpstreamFailureError(x: unknown): x is UpstreamFailureError {
  return (
    hasErrorBrand(x, 'UpstreamFailureError') &&
    typeof x['summary'] === 'string' &&
    typeof x['detail'] === 'string' &&
    (x['status'] === null || typeof x['status'] === 'number')
  );
}

/** What the audit and the caller each read of a failed forward. */
export interface UpstreamFailure {
  /** Stored as `upstream_error`: host-built, bounded. */
  readonly summary: string;
  /** Returned on the `failed` outcome: the service's text. */
  readonly detail: string;
  readonly refusal: Refusal | null;
}

export function describeUpstreamFailure(thrown: unknown): UpstreamFailure {
  const message = thrown instanceof Error ? thrown.message : String(thrown);
  if (isUpstreamRefusalError(thrown)) {
    const { refusal } = thrown;
    const status = 'status' in refusal ? `: ${refusal.status}` : '';
    return {
      summary: `${refusal.code}${status}`,
      detail: `${refusal.code}: ${message}`,
      refusal,
    };
  }
  if (isUpstreamFailureError(thrown)) {
    return { summary: thrown.summary, detail: thrown.detail, refusal: null };
  }
  return {
    summary: `upstream call failed (${upstreamErrorClassName(thrown)})`,
    detail: message,
    refusal: null,
  };
}
