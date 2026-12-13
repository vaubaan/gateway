/**
 * The signature of a message to a generic address (spec §4.2 bis: "every message to it is
 * signed with that secret and dated"), in the Standard Webhooks scheme so that the tool
 * receiving it verifies it with any of that scheme's libraries:
 *
 *   webhook-id          the message's identifier
 *   webhook-timestamp   seconds since the epoch, when it left
 *   webhook-signature   `v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<body>">`
 *
 * The secret is `whsec_` followed by the base64 of 32 random bytes; the HMAC key is those
 * bytes. The body signed is the exact byte string posted. A receiver rejects a timestamp
 * too far from its clock (a replay) and compares in constant time (`verifyWebhook`, here
 * for the tests and as the reference a receiver follows).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** The prefix of a signing secret, as the scheme writes it. */
export const SIGNING_SECRET_PREFIX = 'whsec_';
/** 256 bits: the HMAC-SHA256 key size. */
const SECRET_BYTES = 32;
/** How far a receiver following `verifyWebhook` accepts a timestamp from its clock. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export const WEBHOOK_HEADERS = {
  id: 'webhook-id',
  timestamp: 'webhook-timestamp',
  signature: 'webhook-signature',
} as const;

/** A new signing secret, shown once to the person who adds the address. */
export function generateSigningSecret(): string {
  return `${SIGNING_SECRET_PREFIX}${randomBytes(SECRET_BYTES).toString('base64')}`;
}

/** Whether `value` has the shape of a signing secret this module made. */
export function isSigningSecret(value: string): boolean {
  if (!value.startsWith(SIGNING_SECRET_PREFIX)) return false;
  return Buffer.from(value.slice(SIGNING_SECRET_PREFIX.length), 'base64').length === SECRET_BYTES;
}

function keyOf(secret: string): Buffer {
  if (!isSigningSecret(secret)) throw new Error('not a signing secret');
  return Buffer.from(secret.slice(SIGNING_SECRET_PREFIX.length), 'base64');
}

function signatureOf(secret: string, id: string, timestamp: number, body: string): Buffer {
  return createHmac('sha256', keyOf(secret)).update(`${id}.${timestamp}.${body}`, 'utf8').digest();
}

/** The three headers of one message: its id, when it left (seconds) and its signature. */
export function signWebhook(
  secret: string,
  message: { readonly id: string; readonly timestamp: number; readonly body: string },
): Record<(typeof WEBHOOK_HEADERS)[keyof typeof WEBHOOK_HEADERS], string> {
  const signature = signatureOf(secret, message.id, message.timestamp, message.body);
  return {
    [WEBHOOK_HEADERS.id]: message.id,
    [WEBHOOK_HEADERS.timestamp]: String(message.timestamp),
    [WEBHOOK_HEADERS.signature]: `v1,${signature.toString('base64')}`,
  };
}

/**
 * What a receiver checks: a timestamp within the tolerance of `nowSeconds`, and one `v1`
 * signature of the space-separated list equal to the expected one, in constant time.
 */
export function verifyWebhook(
  secret: string,
  headers: { readonly id: string; readonly timestamp: string; readonly signature: string },
  body: string,
  nowSeconds: number,
): boolean {
  const timestamp = Number(headers.timestamp);
  if (!Number.isInteger(timestamp)) return false;
  if (Math.abs(nowSeconds - timestamp) > WEBHOOK_TOLERANCE_SECONDS) return false;
  const expected = signatureOf(secret, headers.id, timestamp, body);
  return headers.signature.split(' ').some((entry) => {
    const [version, value] = entry.split(',', 2);
    if (version !== 'v1' || value === undefined) return false;
    const given = Buffer.from(value, 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
