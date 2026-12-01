/**
 * The money axis : currency offsets and the owner's ceilings.
 *
 * Spec : docs/spec/meta-ads.md §4.
 *
 * Meta takes budgets and bids in the account currency's minor units, a
 * currency's "offset" being how many minor units make one major unit
 * ("Currency codes", Marketing API docs, read 2026-12-01). The agent and the
 * owner speak in major units (`25.50` EUR) ; the plugin converts.
 */

import type { Resource } from '@vaubaan/plugin-sdk';

/** Currencies Meta counts without minor units (offset 1) ; every other supported one has 100. */
const OFFSET_ONE: ReadonlySet<string> = new Set([
  'CLP',
  'COP',
  'CRC',
  'HUF',
  'IDR',
  'ISK',
  'JPY',
  'KRW',
  'PYG',
  'TWD',
  'VND',
]);

/** Currencies Meta lists with offset 100 (same docs). */
const OFFSET_HUNDRED: ReadonlySet<string> = new Set([
  'DZD',
  'ARS',
  'AUD',
  'BHD',
  'BDT',
  'BOB',
  'BGN',
  'BRL',
  'GBP',
  'CAD',
  'CNY',
  'HRK',
  'CZK',
  'DKK',
  'EGP',
  'EUR',
  'GTQ',
  'HNL',
  'HKD',
  'INR',
  'ILS',
  'JOD',
  'KES',
  'LVL',
  'LTL',
  'MOP',
  'MYR',
  'MXN',
  'NZD',
  'NIO',
  'NGN',
  'NOK',
  'PKR',
  'PEN',
  'PHP',
  'PLN',
  'QAR',
  'RON',
  'RUB',
  'SAR',
  'RSD',
  'SGD',
  'SKK',
  'ZAR',
  'SEK',
  'CHF',
  'THB',
  'TRY',
  'AED',
  'UAH',
  'USD',
  'UYU',
  'VEF',
  'FBZ',
  'VES',
]);

/** The offset of a currency, or `null` when Meta's table does not list it. */
export function offsetOf(currency: string): number | null {
  if (OFFSET_ONE.has(currency)) return 1;
  if (OFFSET_HUNDRED.has(currency)) return 100;
  return null;
}

/** The ceilings an owner sets on an ad account (resource metadata, lists of one string). */
export const CEILINGS = { dailyBudget: 'max_daily_budget', bid: 'max_bid' } as const;
export type Ceiling = (typeof CEILINGS)[keyof typeof CEILINGS];

/** A positive amount in major units, with at most two decimals. */
const AMOUNT = /^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/;

/** The value as a positive amount in major units, or `null`. A number or a decimal string. */
export function amountOf(value: unknown): number | null {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string' || !AMOUNT.test(text)) return null;
  const amount = Number(text);
  return amount > 0 ? amount : null;
}

/** The ceiling the owner set, in major units ; `null` when empty or malformed (fail closed). */
export function ceilingOf(resource: Resource, key: Ceiling): number | null {
  const raw = resource.metadata?.[key];
  if (!Array.isArray(raw) || raw.length !== 1) return null;
  return amountOf(raw[0]);
}

/** The account's currency (`metadata.currency`), or `null`. */
export function currencyOf(resource: Resource): string | null {
  const currency = resource.metadata?.currency;
  return typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : null;
}

/** Major units → minor units, rounded to the unit Meta counts. */
export function toMinor(amount: number, offset: number): number {
  return Math.round(amount * offset);
}
