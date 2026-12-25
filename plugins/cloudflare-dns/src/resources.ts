/**
 * Cloudflare DNS resources — one `Resource` per zone.
 *
 * Spec : docs/spec/vaubaan-gateway.md §0 "Resource", §3.1 (resources per
 *        account) ; docs/spec/gateway-risk-model.md §2.
 *
 * A Cloudflare API token reaches N zones, possibly across accounts. The
 * account exposes **one resource per zone** : `ref` is the zone id (what
 * every tool takes as `zone_id`), `displayName` the zone name, and
 * `metadata` carries the non-secret facts the split needs :
 *   - `account_id`  → the `account[…]` segment of every slice ;
 *   - `zone_name`   → tells an apex record (`example.com`, `@`) from a
 *                     subdomain record (`www.example.com`).
 *
 * DNS has no test/live mode : the owner may label zones later.
 */

import {
  givenName,
  PATH_IDENT,
  pathIdent,
  resourceByName,
  unknownResource,
} from '@vaubaan/plugin-sdk';
import type { Denial, PartsAccount, Resource } from '@vaubaan/plugin-sdk';

import { ACCOUNT_REF, ACCOUNT_TYPE, SERVICE_ID, TOOL, ZONE_TYPE } from './identity.ts';

/** The SDK's path identifier grammar, re-exported for this plugin's modules. */
export { PATH_IDENT, pathIdent };

/** One label of a DNS name : letters, digits, `_` and inner hyphens, 63 characters at most. */
const DNS_LABEL = '[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?';

/**
 * A DNS name as a record or a zone carries it, once lower-cased and without
 * its trailing dots : dotted labels, an optional leading wildcard label
 * (`*.dev.example.com`), 253 characters at most. Service labels
 * (`_dmarc`, `_sip._tcp`) and punycode (`xn--…`) are names ; `@`, a bare
 * `*`, an inner wildcard, an empty label, whitespace, a control or non-ASCII
 * character, a separator or an escape are not.
 */
// nosemgrep: detect-redos -- linear: labels are joined by a literal separator the label class excludes (measured: 20 000 chars in < 1 ms)
export const DNS_NAME = new RegExp(`^(?=.{1,253}$)(?:\\*\\.)?${DNS_LABEL}(?:\\.${DNS_LABEL})*$`);

/**
 * The value as a normalised DNS name (lower case, no trailing dot), or
 * `null`. The one reading of a record name and of a zone name : two names
 * are compared only when both are names. A record name never reaches a URL
 * path — it travels in the JSON body, or percent-encoded in a query string.
 */
export function dnsName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.toLowerCase().replace(/\.+$/, '');
  return DNS_NAME.test(name) ? name : null;
}

/** A record type name (`A`, `AAAA`, `CNAME`, `HTTPS`…) : ASCII letters and digits only. */
export const RECORD_TYPE = /^[A-Za-z][A-Za-z0-9]{0,15}$/;

/** The value as an upper-cased record type, or `null`. ASCII only : no case folding from another script. */
export function recordType(value: unknown): string | null {
  return typeof value === 'string' && RECORD_TYPE.test(value) ? value.toUpperCase() : null;
}

/**
 * Record types whose change affects the whole domain whatever the name :
 * mail routing (MX) and delegation (NS). Together with apex and wildcard
 * names they form the "critical record" overlay of the catalog.
 */
export const CRITICAL_RECORD_TYPES: ReadonlySet<string> = new Set(['MX', 'NS']);

export type RecordSensitivity = 'critical' | 'regular';

export type ResolvedZone = { readonly resource: Resource } | Denial;

const MALFORMED_ZONE_ID = 'zone_id: malformed zone id';

/** The account, the root of the SDK 6 tree, listed first by discovery. */
export const ACCOUNT_RESOURCE: Resource = {
  service: SERVICE_ID,
  ref: ACCOUNT_REF,
  displayName: 'Cloudflare account',
  type: ACCOUNT_TYPE,
};

/** The mission's zones: the account, the SDK 6 root, is none. */
export function zonesOf(resources: readonly Resource[]): Resource[] {
  return resources.filter((r) => r.service === SERVICE_ID && r.type !== ACCOUNT_TYPE);
}

function metadataString(resource: Resource, key: string): string | null {
  const value = resource.metadata?.[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * The Cloudflare account id a zone belongs to, when discovery recorded one
 * that is an identifier (`pathIdent`) ; `null` otherwise, which the
 * reader turns into the glob.
 */
export function accountIdOf(resource: Resource): string | null {
  return pathIdent(metadataString(resource, 'account_id'));
}

/** The zone name (`example.com`), from discovery metadata or the display name. */
export function zoneNameOf(resource: Resource): string | null {
  return metadataString(resource, 'zone_name') ?? (resource.displayName || null);
}

/**
 * Which zone a call targets : the `zone_id` argument, one of the zones given. Anything
 * else is refused — never mapped to a broad slice — and a missing `zone_id` is never
 * deduced, not even the only zone. A refusal names no zone and counts none : `parts`
 * receives every zone of the account, the mission's and the others (handbook
 * plugin-sdk-6-porting, "What a refusal of parts() says"), so it repeats only what the
 * agent gave and points to `list_zones`.
 *
 * `zone_id` names a zone by its id (the resource's ref, matched as given), or a zone the
 * mission reaches by its DNS name (`zoneNameOf`, the name Cloudflare listed at discovery;
 * `resourceByName`: the account's zones outside the mission are never looked at for a name,
 * P923). A DNS name is case-insensitive : both sides are read by `dnsName` (lower case, no
 * trailing dot) and must then be equal, so `Example.COM.` names `example.com` and nothing
 * else. A name no mission zone carries is declined as an id no zone bears
 * (`unknownResource`), whatever the account holds under it; a name several mission zones carry
 * (the same domain in two Cloudflare accounts) is declined naming their ids.
 * Whichever branch found it, the answer is the resource, whose ref is path-safe
 * (`pathIdent`) : it is the zone segment of the request path and of the slice — the name
 * given never reaches either.
 */
export function resolveZoneResource(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
): ResolvedZone {
  const own = zonesOf(resources);
  const explicit = args.zone_id;
  if (explicit === undefined || explicit === null || explicit === '') {
    return { denied: ZONE_ID_MISSING };
  }
  const byRef = own.find((r) => r.ref === explicit);
  if (byRef !== undefined) return pathSafe(byRef);
  const name = dnsName(explicit);
  if (name !== null) {
    const byName = resourceByName(own, account, (r) => dnsName(zoneNameOf(r)) === name, {
      type: ZONE_TYPE,
      argument: 'zone_id',
      value: String(explicit),
    });
    if (byName !== undefined) return 'denied' in byName ? byName : pathSafe(byName);
  }
  const zoneId = pathIdent(explicit);
  // No ref, and no resource's name: a value no resource bears, unless it is no name at all
  // (`givenName`), so a name outside the mission and one nowhere read alike (P923).
  if (zoneId === null && name === null && givenName(explicit) === null) {
    return { denied: MALFORMED_ZONE_ID };
  }
  return unknownResource(ZONE_TYPE, String(explicit));
}

/** Where the agent finds the zones it may name : the list answers within the mission. */
const LIST_HINT = `${TOOL.listZones} lists the ones you can name.`;

/** The refusal of a call that names no zone. */
export const ZONE_ID_MISSING = `zone_id: argument missing; name one with zone_id. ${LIST_HINT}`;

/** The resource, when its ref may be a path segment. */
function pathSafe(resource: Resource): ResolvedZone {
  return pathIdent(resource.ref) === null ? { denied: MALFORMED_ZONE_ID } : { resource };
}

/**
 * Is a record "critical" — apex (`example.com`, `@`), wildcard at the apex
 * (`*.example.com`, `*`), or of a critical type (MX, NS) ? Conservative :
 * a record is ordinary only when its type is a type name (`recordType`),
 * its name and the zone name are both DNS names (`dnsName`) and the two
 * differ. Anything the grammars do not read — `@`, a bare `*`, an empty
 * name, whitespace, a control or non-ASCII character (punycode is not
 * normalised here, so the two could never be compared), a separator, an
 * escape, an unknown zone name — is critical : the service may read as the
 * apex a name this function cannot compare with it.
 */
export function isCriticalRecord(type: string, name: string, zoneName: string | null): boolean {
  const t = recordType(type);
  if (t === null || CRITICAL_RECORD_TYPES.has(t)) return true;
  const n = dnsName(name);
  if (n === null) return true;
  const z = dnsName(zoneName);
  if (z === null) return true;
  return n === z || n === `*.${z}`;
}

/**
 * The sensitivity a record write declares through its arguments. `type`
 * and `name` must both be strings for the write to count as regular ;
 * anything else is taken as critical, so an under-specified update or
 * deletion can never slip past the critical-record risk.
 */
export function recordSensitivity(
  args: Readonly<Record<string, unknown>>,
  zoneName: string | null,
): RecordSensitivity {
  const { type, name } = args;
  if (typeof type !== 'string' || typeof name !== 'string') return 'critical';
  return isCriticalRecord(type, name, zoneName) ? 'critical' : 'regular';
}
