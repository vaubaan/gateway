/**
 * The argument readers of a `meta-ads` call (`call.ts`): each refuses a value it cannot take,
 * with a sentence that states no fact of the account, and the slice helpers.
 *
 * Spec     : docs/spec/meta-ads.md §3.3, §4, §6.
 */
import type { Denial, Resource, Slice, SliceSegment } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';
import { amountOf, ceilingOf, currencyOf, offsetOf, toMinor, type Ceiling } from './money.ts';

/** A Graph id : digits only. */
export const ID = /^[1-9][0-9]{0,24}$/;

/** An image hash, as Meta answers it: 32 hexadecimal digits. */
export const HASH = /^[0-9a-f]{32}$/;

/** The largest image `upload_image` takes, once decoded (spec §6). */
export const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

/** A time Meta takes: ISO 8601 with its offset. */
export const TIME =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(Z|[+-][0-9]{2}:?[0-9]{2})$/;

/** One label of a domain name: letters, digits and inner hyphens, 1 to 63 of them. */
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** The last label: 2 to 63 letters. */
const DOMAIN_TOP = /^[a-z]{2,63}$/;

/**
 * A domain without scheme nor path (`example.com`): at most 253 characters, two labels or more,
 * read label by label so no expression backtracks over the whole name.
 */
export function isDomain(value: string): boolean {
  if (value.length === 0 || value.length > 253) return false;
  const labels = value.split('.');
  const top = labels.pop();
  return (
    labels.length > 0 &&
    top !== undefined &&
    DOMAIN_TOP.test(top) &&
    labels.every((label) => DOMAIN_LABEL.test(label))
  );
}

// ─────────────────────────────────────────────────────────────────────────────

export class Refused extends Error {
  constructor(readonly denial: Denial) {
    super(denial.denied);
  }
}

export function refuse(message: string): never {
  throw new Refused({ denied: message });
}

export function idOf(args: Readonly<Record<string, unknown>>, name: string, shown = name): string {
  const value = args[name];
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !ID.test(text)) refuse(`${shown}: expected a numeric Meta id`);
  return text;
}

export function textOf(
  args: Readonly<Record<string, unknown>>,
  name: string,
  max: number,
  required = false,
): string | undefined {
  const value = args[name];
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
    refuse(`${name}: expected a non-empty string of at most ${max} characters`);
  }
  return value;
}

export function httpsOf(value: unknown, name: string): string {
  if (typeof value === 'string' && value.length <= 2048 && !/\s/.test(value)) {
    try {
      const url = new URL(value);
      if (
        url.protocol === 'https:' &&
        url.hostname !== '' &&
        url.username === '' &&
        url.password === ''
      )
        return value;
    } catch {
      // refused below
    }
  }
  return refuse(`${name}: expected an https address`);
}

export function idsOf(args: Readonly<Record<string, unknown>>, name: string): string[] {
  const value = args[name];
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50)
    refuse(`${name}: expected a list of numeric Meta ids`);
  return value.map((_, i) => idOf(value as unknown as Record<string, unknown>, String(i), name));
}

export function hashOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || !HASH.test(value)) refuse(`${name}: expected an image hash`);
  return value;
}

export function listOf<T extends string>(
  args: Readonly<Record<string, unknown>>,
  name: string,
  values: readonly T[],
): T[] | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((v) => (values as readonly unknown[]).includes(v))
  ) {
    refuse(`${name}: expected a list of ${values.join(', ')}`);
  }
  return [...new Set(value as T[])];
}

export function oneOf<T extends string>(
  args: Readonly<Record<string, unknown>>,
  name: string,
  values: readonly T[],
): T {
  const value = args[name];
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    refuse(`${name}: expected one of ${values.join(', ')}`);
  }
  return value as T;
}

export function pageOf(args: Readonly<Record<string, unknown>>): {
  limit?: number;
  after?: string;
} {
  const limit = args.limit;
  if (
    limit !== undefined &&
    (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100)
  ) {
    refuse('limit: expected an integer from 1 to 100');
  }
  const after = args.after;
  if (
    after !== undefined &&
    (typeof after !== 'string' || !/^[A-Za-z0-9_=-]{1,512}$/.test(after))
  ) {
    refuse('after: expected the paging cursor Meta returned');
  }
  return { limit: limit, after: after };
}

/**
 * An amount checked against the account's ceiling and converted to minor units. A refusal
 * repeats the amount the agent gave and states no fact of the account: neither its ref, its
 * ceiling, its currency, nor whether a ceiling is set (`parts` receives every resource of the
 * account, the mission's and the others; handbook plugin-sdk-6-porting, "What a refusal of
 * parts() says"). One text answers an amount above the ceiling, a ceiling not set and a
 * currency not read, so none tells them apart.
 */
export function withinCeiling(
  resource: Resource,
  value: unknown,
  name: string,
  ceiling: Ceiling,
): string {
  const amount =
    amountOf(value) ??
    refuse(`${name}: expected a positive amount in major units, at most two decimals`);
  const outside = (): never =>
    refuse(
      `${name}: ${amount} is not within the ${ceiling} ceiling of the ad account you named; its owner sets each ceiling on the gateway's Meta Ads account page, with Settings on the ad account's line in its label's card (under "What an agent may do on each label"), in major units of the account's currency; the next call reads it`,
    );
  const currency = currencyOf(resource) ?? outside();
  const offset = offsetOf(currency) ?? outside();
  const max = ceilingOf(resource, ceiling) ?? outside();
  if (amount > max) outside();
  return String(toMinor(amount, offset));
}

export const name = (value: string): SliceSegment => ({ kind: 'name', value });
export const ident = (value: string): SliceSegment => ({ kind: 'ident', value });

export function slice(action: 'R' | 'W', account: string, path: readonly SliceSegment[]): Slice {
  return { service: SERVICE_ID, path: [name('account'), ident(account), ...path], action };
}
