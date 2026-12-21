/**
 * Recipient zoning and resource kinds — pure helpers shared by the
 * classifier, the executor and `describe_zones`.
 *
 * Spec : docs/spec/brevo.md §3, §4 ; the rules are Resend's
 *        (docs/spec/resend.md §4), adapted from `plugins/resend/src/zones.ts`
 *        and `resources.ts` (a plugin imports the SDK only, so they are copied).
 *
 * Brevo names a recipient `{ email, name? }` : the address is its own field,
 * so it must be a bare address (no display name to parse) ; the name is
 * checked apart and never decides a zone.
 */

import type { Resource } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';
import { LIST_TYPE, SENDING_DOMAIN_TYPE } from './resource-types.ts';

export const TO_ZONES = ['internal', 'allowlist', 'external-unbounded'] as const;
export type ToZone = (typeof TO_ZONES)[number];

const ZONE_RANK: Readonly<Record<ToZone, number>> = {
  internal: 0,
  allowlist: 1,
  'external-unbounded': 2,
};

/** One label of a host name : letters, digits and inner hyphens, 63 characters at most. */
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';

/** A bare address : no space, bracket, quote, list separator or second `@`. */
// nosemgrep: detect-redos -- linear: labels are joined by a literal separator the label class excludes
const ADDRESS = new RegExp(`^(?=.{3,254}$)[^\\s<>@",;\\\\]{1,64}@${LABEL}(?:\\.${LABEL})+$`, 'i');

/** A sending domain : dotted labels, 253 characters at most. */
// nosemgrep: detect-redos -- linear: labels are joined by a literal separator the label class excludes
const DOMAIN = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`, 'i');

/** A display name : no control character, no angle bracket, no quote. */
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const DISPLAY_NAME = /^[^<>"\\\u0000-\u001f\u007f]{1,128}$/;

export interface EmailAddress {
  /** Lower-cased `local@domain`. */
  readonly address: string;
  /** Lower-cased domain part. */
  readonly domain: string;
}

/** A bare address, lower-cased, or `null`. */
export function parseAddress(value: unknown): EmailAddress | null {
  if (typeof value !== 'string' || !ADDRESS.test(value)) return null;
  const address = value.toLowerCase();
  return { address, domain: address.slice(address.lastIndexOf('@') + 1) };
}

/** A domain name, lower-cased, or `null`. */
export function domainName(value: unknown): string | null {
  return typeof value === 'string' && DOMAIN.test(value) ? value.toLowerCase() : null;
}

/** A display name, or `null` when it could carry a header break or a second address. */
export function displayName(value: unknown): string | null {
  return typeof value === 'string' && DISPLAY_NAME.test(value) ? value : null;
}

/** Zone lists of a sending domain (metadata keys of the domain resource, owner-edited). */
export interface ZoneConfig {
  readonly internal_domains: readonly string[];
  readonly allowlist_domains: readonly string[];
  readonly allowlist_addresses: readonly string[];
}

export const EMPTY_ZONE_CONFIG: ZoneConfig = {
  internal_domains: [],
  allowlist_domains: [],
  allowlist_addresses: [],
};

/** The zone lists of a domain resource ; a malformed or absent list is empty (fail closed). */
export function zoneConfigOf(resource: Resource): ZoneConfig {
  const raw = resource.metadata ?? {};
  return {
    internal_domains: stringList(raw.internal_domains),
    allowlist_domains: stringList(raw.allowlist_domains),
    allowlist_addresses: stringList(raw.allowlist_addresses),
  };
}

function stringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x): x is string => typeof x === 'string')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

export function zoneOfAddress(recipient: EmailAddress, config: ZoneConfig): ToZone {
  if (config.internal_domains.includes(recipient.domain)) return 'internal';
  if (config.allowlist_addresses.includes(recipient.address)) return 'allowlist';
  if (config.allowlist_domains.includes(recipient.domain)) return 'allowlist';
  return 'external-unbounded';
}

/** Worst zone across the recipients : one external recipient makes the send external. */
export function worstZone(recipients: readonly EmailAddress[], config: ZoneConfig): ToZone {
  let worst: ToZone = 'internal';
  for (const recipient of recipients) {
    const zone = zoneOfAddress(recipient, config);
    if (ZONE_RANK[zone] > ZONE_RANK[worst]) worst = zone;
  }
  return worst;
}

// ─────────────────────────────────────────────────────────────────────────────
// Resource kinds
// ─────────────────────────────────────────────────────────────────────────────

export type BrevoResourceKind = 'domain' | 'list';

/** What a resource is, from its declared type (SDK 6), never from a fact of its metadata. */
export function kindOf(resource: Resource): BrevoResourceKind | null {
  if (resource.service !== SERVICE_ID) return null;
  if (resource.type === SENDING_DOMAIN_TYPE) return 'domain';
  return resource.type === LIST_TYPE ? 'list' : null;
}

export function domainResources(resources: readonly Resource[]): Resource[] {
  return resources.filter((r) => kindOf(r) === 'domain');
}

export function listResources(resources: readonly Resource[]): Resource[] {
  return resources.filter((r) => kindOf(r) === 'list');
}
