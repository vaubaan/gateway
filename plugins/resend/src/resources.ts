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
 *
 *   - **segments** — the contact lists broadcasts target (Resend renamed
 *     Audiences to Segments in November 2025 ; the Audiences API is
 *     deprecated). `ref` is the segment id ; every broadcast operation names
 *     its segment, so a broadcast reaches its segment the same way.
 *
 * Contacts are account-level in the current API (a contact belongs to zero or
 * more segments) and are not resources ; sent emails are not resources either.
 */

import { PATH_IDENT, pathIdent, unknownResource } from '@vaubaan/plugin-sdk';
import type { Denial, Resource } from '@vaubaan/plugin-sdk';

import { SEGMENT_TYPE, SENDING_DOMAIN_TYPE, SERVICE_ID } from './identity.ts';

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

/** The value as a domain ref (lower-cased), or `null`. Shared by `parts` and `execute`. */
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

/** How a contact selector is sent. */
export interface ContactSelector {
  /** The path segment, ready to interpolate. */
  readonly segment: string;
}

/**
 * A contact selector — a contact id or an email address — or `null`. Shared
 * by `parts` and `execute`. An id is interpolated as it is. An address is
 * percent-encoded into one segment : its `@` becomes `%40`, so the segment is
 * never a dot segment, and the grammar leaves no character that could end it.
 */
export function contactSelector(value: unknown): ContactSelector | null {
  const id = pathIdent(value);
  if (id !== null) return { segment: id };
  if (typeof value === 'string' && CONTACT_EMAIL.test(value)) {
    return { segment: encodeURIComponent(value) };
  }
  return null;
}

export const RESOURCE_KINDS = ['domain', 'segment'] as const;
export type ResendResourceKind = (typeof RESOURCE_KINDS)[number];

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

export type Resolved = { readonly resource: Resource } | Denial;

/**
 * The sending-domain resource a `from` domain names. Exact match on the
 * verified domain or subdomain (Resend refuses a `from` on any other domain) ;
 * a domain not among those given is refused, never widened, and the refusal names none.
 */
export function resolveDomain(fromDomain: string, resources: readonly Resource[]): Resolved {
  const ref = domainRef(fromDomain);
  const found = domainResources(resources).find((r) => r.ref === ref);
  return found ? { resource: found } : unknownResource(SENDING_DOMAIN_TYPE, ref);
}

/** The domain resource an explicit `domain` argument names (domain tools). */
export function resolveDomainArg(value: unknown, resources: readonly Resource[]): Resolved {
  const ref = domainName(value);
  if (ref === null) return { denied: 'domain: missing or malformed ref' };
  const found = domainResources(resources).find((r) => r.ref === ref);
  return found ? { resource: found } : unknownResource(SENDING_DOMAIN_TYPE, ref);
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
  return found ? { resource: found } : unknownResource(SEGMENT_TYPE, ref);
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
