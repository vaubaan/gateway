/**
 * A resource's ref as a page shows it when no name is known (intent
 * let-my-agent-work-alone-on-a-mission, "Read the resources of a request and of the Activity by
 * their names"): each long opaque identifier in it cut to its first eight characters and an
 * ellipsis, the rest as it is. Railway's `9d6150be-44bd-…:1dc0622b-59c7-…` reads
 * `9d6150be…:1dc0622b…`; `acme/app`, a branch name and a short id stay whole. The whole ref
 * goes on hover (`title`). Pure and browser-safe.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A token of 20 or more letters, digits and underscores, with both letters and digits. */
const OPAQUE = /^(?=.*\d)(?=.*[A-Za-z])\w{20,}$/;
const KEPT = 8;

function isOpaque(segment: string): boolean {
  return UUID.test(segment) || OPAQUE.test(segment);
}

/** `ref` with each opaque identifier shortened, its separators (`:`, `/`) kept. */
export function shortRef(ref: string): string {
  return ref
    .split(/([:/])/)
    .map((segment) => (isOpaque(segment) ? `${segment.slice(0, KEPT)}…` : segment))
    .join('');
}
