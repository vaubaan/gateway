/**
 * What the gateway itself keeps of a service's failure: the HTTP status and a short
 * reason it writes itself — never text the service sent (ADR
 * provider-error-text-stays-with-the-agent).
 *
 * A service's error body can echo the credential it was given (the offending header,
 * a URL with `?apikey=`), on purpose or not. The plugins quote it in their error
 * messages for the calling agent; everything the gateway logs, persists (discovery
 * state, audit) or renders on a page goes through `serviceFailureReason` instead.
 *
 * One exception, written by the plugin and not by the service: a
 * `CredentialRefusal` carries a sentence the plugin authored ("the token lacks
 * the scope boards:write"), which is kept as it is (one line, bounded). The
 * plugin's rule is to quote nothing the service sent in it (ADR
 * provider-error-text-stays-with-the-agent, amendment of 2026-10-21).
 *
 * A second one, at connect time only (amendment of 2026-10-31): the sentence of an
 * `UpstreamAuthError` thrown while the person connects — "Gmail refused the IMAP
 * sign-in of x: the app password is wrong…" — names the fix, so it is kept, on one
 * line, bounded, with every value of the credential being connected masked first.
 * Only the connect page sees it: the caller passes the credential it just received,
 * and a call without one (refresh, a later discovery, the log) keeps the status
 * alone.
 */
import type { CredentialSecret } from '@vaubaan/plugin-sdk';
import {
  isCredentialRefusal,
  isServiceConnectionError,
  isUpstreamAuthError,
  isUpstreamHttpError,
  type UpstreamAuthError,
} from '@vaubaan/shared';

import {
  ConnectError,
  OAuthBrokerUnavailableError,
  oneLine,
  ServiceUnreachableError,
} from './errors';
import { OAuth2RegistrationError, OAuth2TokenError } from './oauth2';
import { OAuth2ClientMissing } from './oauth2-clients';
import { OAuthBrokerError } from './oauth-broker';

/** An OAuth `error` code is a token of the protocol (RFC 6749 §5.2), never free text. */
const OAUTH_ERROR_CODE = /^[a-z_]{1,40}$/;
/** An error class name is shown only when it looks like one. */
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,40}$/;

/** A network error code (`ECONNREFUSED`), the only part of a code that is kept. */
const NETWORK_CODE = /^E[A-Z]{2,20}$/;
/** How long the logged sentence of a connection failure may be. */
const CONNECTION_DETAIL_MAX = 200;
/** A PEM block, whole or cut short: a key never reaches a log line. */
const PEM_BLOCK = /-----BEGIN [^-]{1,40}-----[\s\S]*?(?:-----END [^-]{1,40}-----|$)/g;
/** A run that looks like base64 (a key, a fingerprint, a token). */
const LONG_BASE64 = /[A-Za-z0-9+/=_-]{41,}/g;

/** A credential value shorter than this is not masked (an empty field, a port). */
const MASKED_MIN_LENGTH = 4;
export const MASK = '[credential]';

/** The reason of a service that did not answer before the deadline. */
export const SERVICE_TIMED_OUT = 'the service did not answer in time';
/** The reason of a service the network did not reach. */
export const SERVICE_UNREACHABLE = 'the service could not be reached';
/** How the reason of a credential the service rejected begins. */
export const CREDENTIAL_REJECTED = 'the service rejected the credential';

/** Every string the credential carries (a token, a password, a user name, a key file). */
function credentialValues(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (typeof value === 'string') {
    if (value.length >= MASKED_MIN_LENGTH) into.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) credentialValues(item, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) credentialValues(item, into);
  }
  return into;
}

/** The sentence with each value of the credential, as is and URL-encoded, replaced by `MASK`. */
export function maskCredential(sentence: string, credential: CredentialSecret): string {
  const values = [...credentialValues(credential)].flatMap((v) => [v, encodeURIComponent(v)]);
  // Longest first: a value that contains another is masked whole.
  values.sort((a, b) => b.length - a.length);
  let masked = sentence;
  for (const value of values) masked = masked.split(value).join(MASK);
  return masked;
}

/** The plugin's sentence of a rejection at connect time: masked, one bounded line, with its status. */
function connectSentence(err: UpstreamAuthError, credential: CredentialSecret): string {
  const line = oneLine(maskCredential(err.message, credential));
  const status = `HTTP ${err.upstreamStatus}`;
  return line.includes(status) ? line : `${line} (${status})`;
}

/**
 * The reason of a service failure in the gateway's words. `connecting`: the
 * credential the person is connecting right now, given only by the connect page's
 * checks (`verify`, the first discovery): a rejection then keeps the plugin's
 * sentence, masked.
 */
/**
 * The sentence shown with the service's name in front, once: a plugin that
 * already wrote it ("Vercel: this token does not open…") is not prefixed again.
 */
export function namedByService(serviceName: string, sentence: string): string {
  return sentence.startsWith(`${serviceName}:`) ? sentence : `${serviceName}: ${sentence}`;
}

/** The network code of a connection failure, when it is one. */
function networkCodeOf(code: string | null): string | null {
  return code !== null && NETWORK_CODE.test(code) ? code : null;
}

/**
 * The log fields of a connection failure a plugin typed (`ServiceConnectionError`):
 * its stage, its network code, its sentence on one line with any key material cut out.
 * Empty for any other error. The sentence is the plugin's, never stored nor shown.
 */
export function serviceFailureFields(err: unknown): Record<string, string> {
  if (!isServiceConnectionError(err)) return {};
  const code = networkCodeOf(err.code);
  const detail = oneLine(err.message.replace(PEM_BLOCK, '[key]').replace(LONG_BASE64, '[cut]'));
  return {
    stage: err.stage,
    ...(code !== null ? { code } : {}),
    detail:
      detail.length > CONNECTION_DETAIL_MAX
        ? `${detail.slice(0, CONNECTION_DETAIL_MAX - 1)}…`
        : detail,
  };
}

export function serviceFailureReason(err: unknown, connecting?: CredentialSecret): string {
  if (isCredentialRefusal(err)) return oneLine(err.message);
  if (isServiceConnectionError(err)) {
    if (err.stage === 'unreachable') return SERVICE_UNREACHABLE;
    if (err.stage === 'timeout') return SERVICE_TIMED_OUT;
    const code = networkCodeOf(err.code);
    return `the connection to the service failed (${err.stage}${code !== null ? `, ${code}` : ''})`;
  }
  if (isUpstreamAuthError(err)) {
    if (connecting !== undefined && err.message.trim() !== '') {
      return connectSentence(err, connecting);
    }
    return `${CREDENTIAL_REJECTED} (HTTP ${err.upstreamStatus})`;
  }
  if (isUpstreamHttpError(err)) return `the service answered HTTP ${err.status}`;
  if (err instanceof OAuth2TokenError) {
    if (err.status === 0) return 'the token endpoint could not be reached';
    const code =
      err.oauthError !== null && OAUTH_ERROR_CODE.test(err.oauthError)
        ? ` (${err.oauthError})`
        : '';
    return `the token endpoint answered HTTP ${err.status}${code}`;
  }
  if (err instanceof OAuth2RegistrationError) {
    if (err.status === 0) return 'the registration endpoint could not be reached';
    const code =
      err.oauthError !== null && OAUTH_ERROR_CODE.test(err.oauthError)
        ? ` (${err.oauthError})`
        : '';
    return `the registration endpoint answered HTTP ${err.status}${code}`;
  }
  if (err instanceof OAuth2ClientMissing) return 'no OAuth client is registered for this service';
  // The broker's failure, in the gateway's words (the message never quotes the broker).
  if (err instanceof OAuthBrokerError || err instanceof OAuthBrokerUnavailableError) {
    return oneLine(err.message);
  }
  if (err instanceof ConnectError) return err.code;
  if (err instanceof ServiceUnreachableError) return SERVICE_UNREACHABLE;
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return SERVICE_TIMED_OUT;
  }
  if (err instanceof TypeError) return SERVICE_UNREACHABLE;
  if (err instanceof Error && ERROR_NAME.test(err.name))
    return `the service call failed (${err.name})`;
  return 'the service call failed';
}
