/**
 * Resend resources — one `Resource` per sending domain and one per segment.
 *
 * Spec : docs/spec/vaubaan-gateway.md §0 "Resource", §3.1 (resource selection
 *        per mission) ; docs/spec/gateway-risk-model.md §4.7 (what a mission holds).
 *
 * A Resend API key authenticates one account. Inside it, two kinds of things
 * are worth selecting per mission and labelling :
 *
 *   - **domains** — the verified sending domains (`notifications.acme.com`).
 *     `ref` is the domain name ; the owner labels it. A send is rooted at
 *     the domain of its `from` address (first ident = ref), so it reaches the
 *     label or named domain of the mission that holds it.
 *     The recipient-zone configuration (`internal_domains`,
 *     `allowlist_domains`, `allowlist_addresses`) lives in the domain
 *     resource's `metadata` : the owner edits it, the classifier reads it.
 *
 *   - **segments** — the contact lists broadcasts target (Resend renamed
 *     Audiences to Segments in November 2025 ; the Audiences API is
 *     deprecated). `ref` is the segment id ; every broadcast operation names
 *     its segment, so a broadcast reaches its segment the same way.
 *
 * Contacts are account-level in the current API (a contact belongs to zero or
 * more segments) and are not resources ; sent emails are not resources either.
 */

import { PATH_IDENT, pathIdent } from '@vaubaan/plugin-sdk';
import type { Resource } from '@vaubaan/plugin-sdk';

import { SEGMENT_TYPE, SENDING_DOMAIN_TYPE, SERVICE_ID, TOOL } from './identity.ts';

/** The SDK's path identifier grammar, re-exported for this plugin's modules. */
export { PATH_IDENT, pathIdent };

/** One label of a host name : letters, digits and inner hyphens, 63 characters at most. */
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';

/**
 * A sending domain as the `domain` argument names it : dotted labels, 253
 * characters at most. It is matched against the mission's domain refs and
 * never reaches a request — the path carries the resource's `domain_id`.
 */
// nosemgrep: detect-redos -- linear: labels are joined by a literal separator the label class excludes (measured: 20 000 chars in < 1 ms)
export const DOMAIN_NAME = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`, 'i');

/** The value as a domain ref (lower-cased), or `null`. Shared by `classify` and `execute`. */
export function domainName(value: unknown): string | null {
  return typeof value === 'string' && DOMAIN_NAME.test(value) ? domainRef(value) : null;
}

/**
 * An email address that names a contact in the request path : a bare
 * `local@domain` (no display name, no surrounding space) whose local part
 * holds letters, digits and `. _ + ' -` only — no separator, no
 * percent-escape, no query or fragment delimiter.
 */
// nosemgrep: detect-redos -- linear: labels are joined by a literal separator the label class excludes (measured: 20 000 chars in < 1 ms)
export const CONTACT_EMAIL = new RegExp(
  `^(?=.{3,254}$)[A-Za-z0-9._+'-]{1,64}@${LABEL}(?:\\.${LABEL})+$`,
  'i',
);

/** How a contact selector is sent (`segment`) and how the classifier names it (`ident`). */
export interface ContactSelector {
  /** The path segment, ready to interpolate. */
  readonly segment: string;
  /** The slice ident : the id itself, or the glob for a contact named by address. */
  readonly ident: string;
}

/**
 * A contact selector — a contact id or an email address — or `null`. Shared
 * by `classify` and `execute`. An id is interpolated as it is. An address is
 * percent-encoded into one segment : its `@` becomes `%40`, so the segment is
 * never a dot segment, and the grammar leaves no character that could end it.
 * An address is an unknown member for the classifier : the glob.
 */
export function contactSelector(value: unknown): ContactSelector | null {
  const id = pathIdent(value);
  if (id !== null) return { segment: id, ident: id };
  if (typeof value === 'string' && CONTACT_EMAIL.test(value)) {
    return { segment: encodeURIComponent(value), ident: '*' };
  }
  return null;
}

export const RESOURCE_KINDS = ['domain', 'segment'] as const;
export type ResendResourceKind = (typeof RESOURCE_KINDS)[number];

/** Recipient zones of a sending domain (metadata keys on the domain resource). */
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

/**
 * The kind of a resource: its SDK 6 type (a sending domain, a segment), or the 5.x `kind`
 * marker of its metadata; `null` for the root, a resource of another service or one without
 * either.
 */
export function kindOf(resource: Resource): ResendResourceKind | null {
  if (resource.service !== SERVICE_ID) return null;
  if (resource.type === SENDING_DOMAIN_TYPE) return 'domain';
  if (resource.type === SEGMENT_TYPE) return 'segment';
  if (resource.type !== undefined) return null;
  const kind = resource.metadata?.kind;
  return kind === 'domain' || kind === 'segment' ? kind : null;
}

export function domainResources(resources: readonly Resource[]): Resource[] {
  return resources.filter((r) => kindOf(r) === 'domain');
}

export function segmentResources(resources: readonly Resource[]): Resource[] {
  return resources.filter((r) => kindOf(r) === 'segment');
}

/** `Notifications.Acme.com` → `notifications.acme.com` : refs are lower-case domain names. */
export function domainRef(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * The zone configuration of a domain resource. Lists are lower-cased ; any
 * malformed or absent list is empty, so a freshly discovered domain classifies
 * every recipient as `external-unbounded` until the owner fills the lists.
 */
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

export type Resolved = { readonly resource: Resource } | { readonly denied: string };

/**
 * The sending-domain resource a `from` domain names. Exact match on the
 * verified domain or subdomain (Resend refuses a `from` on any other domain) ;
 * a domain not among those given is refused, never widened, and the refusal names none.
 */
export function resolveDomain(fromDomain: string, resources: readonly Resource[]): Resolved {
  const ref = domainRef(fromDomain);
  const found = domainResources(resources).find((r) => r.ref === ref);
  return found
    ? { resource: found }
    : {
        denied: `from: '${ref}' is not a known sending domain; send from one. ${TOOL.listDomains} lists the ones you can name.`,
      };
}

/** The domain resource an explicit `domain` argument names (domain tools). */
export function resolveDomainArg(value: unknown, resources: readonly Resource[]): Resolved {
  const ref = domainName(value);
  if (ref === null) return { denied: 'domain: missing or malformed ref' };
  const found = domainResources(resources).find((r) => r.ref === ref);
  return found
    ? { resource: found }
    : {
        denied: `domain: '${ref}' is not a known sending domain; name one with domain. ${TOOL.listDomains} lists the ones you can name.`,
      };
}

/**
 * The segment resource an explicit `segment_id` argument names (segment,
 * contact and broadcast tools). The resolved ref is always a `pathIdent` : it
 * is a segment of the request path.
 */
export function resolveSegmentArg(value: unknown, resources: readonly Resource[]): Resolved {
  const ref = pathIdent(value);
  if (ref === null) return { denied: 'segment_id: missing or malformed ref' };
  const found = segmentResources(resources).find((r) => r.ref === ref);
  return found
    ? { resource: found }
    : {
        denied: `segment_id: '${ref}' is not a known segment; name one with segment_id. ${TOOL.listSegments} lists the ones you can name.`,
      };
}

export type ResolvedDomainId = { readonly id: string } | { readonly denied: string };

/**
 * The Resend id of a domain resource, from the metadata discovery wrote. It
 * is the domain segment of the request path, so it must be a `pathIdent` :
 * metadata is not an argument, but it is not trusted to be a path segment.
 */
export function domainIdOf(resource: Resource): ResolvedDomainId {
  const raw = resource.metadata?.domain_id;
  if (typeof raw !== 'string' || raw.length === 0) {
    return {
      denied: `resource '${resource.ref}' carries no domain_id — refresh the account's resources`,
    };
  }
  const id = pathIdent(raw);
  return id === null
    ? { denied: `resource '${resource.ref}' carries a malformed domain_id` }
    : { id };
}
