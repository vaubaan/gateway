/**
 * Correspondents and attendees (SDK 6): the people a mail goes to or comes from, the guests of
 * an event, the recipients of a send. One shape for every mail, calendar and sending plugin.
 *
 * Spec: docs/spec/gateway-risk-model.md §2.3 (a correspondent's domain is a rule field), §3.1
 * (fail closed on the parent), §7.5. Guide: docs/handbook/plugin-sdk-6-porting.md,
 * "Correspondents".
 *
 * - The type hangs under the mailbox, the calendar or the sending account; calls name its
 *   resources and nothing lists them (`finding: 'named'`). A resource's ref and name are its
 *   address, lowercase; `domain` is a rule field. Users sort addresses by rules (`domain` is
 *   `acme.example`, `name` is `ceo@partner.example`); an address no rule matches is Unsorted
 *   and carries no rights. No default rule.
 * - When lists of the parent decide who it may reach (a sending domain's allowlist), the same
 *   address under two parents is two resources: the type is made `underParent` and the parts
 *   name the parent, so a rule can say "parent is D1 and domain is acme.example".
 * - A call that names its people has one part per distinct address (`correspondentParts`):
 *   each must pass, and a call counts once per label and action (§10), never per address.
 * - A call that cannot name them (a thread whose sender is known only once it is read) has a
 *   part of an action of its own on the parent instead (`gmail.read-any-sender` on the
 *   mailbox): the plugin declares it, this module has nothing to add.
 *
 * Pure.
 */

import { QUALIFIED_REF_SEPARATOR } from './item-refs.ts';
import type { Part } from './parts.ts';
import type { ServiceWord } from './paths.ts';
import type { ResourceType } from './resource-types.ts';

/** The rule field of a correspondent's domain. */
export const CORRESPONDENT_DOMAIN_FIELD = 'domain';

/** A correspondent's name in the service's word: its address. */
export const CORRESPONDENT_NAME_WORD = 'address';

/** The longest address the helper accepts (RFC 5321's path limit). */
const ADDRESS_MAX_LENGTH = 320;

/** A local part: no space, no `@`, none of the characters that delimit an address. */
const LOCAL_PART_RE = /^[^\s@<>(),;:"[\]\\]+$/;
/** One label of a domain name. */
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

function isAddress(address: string): boolean {
  const at = address.lastIndexOf('@');
  if (at <= 0 || address.length > ADDRESS_MAX_LENGTH) return false;
  const labels = address.slice(at + 1).split('.');
  return (
    LOCAL_PART_RE.test(address.slice(0, at)) &&
    labels.length >= 2 &&
    labels.every((label) => label.length <= 63 && DOMAIN_LABEL_RE.test(label))
  );
}

/**
 * The address a part names for one recipient, sender or guest: trimmed, lowercase, without
 * the display name of `Ada <ada@acme.example>` nor a `mailto:` prefix; `null` when it is no
 * address. Pure.
 */
export function correspondentAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const bracket = /<([^<>]+)>\s*$/.exec(value);
  let address = (bracket ? bracket[1]! : value).trim().toLowerCase();
  if (address.startsWith('mailto:')) address = address.slice('mailto:'.length);
  return isAddress(address) ? address : null;
}

/** The domain of an address `correspondentAddress` gave. Pure. */
export function correspondentDomain(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1);
}

/**
 * The resource type of the people a plugin's calls name, under `parent`: named by calls, its
 * name an address, `domain` a rule field, no default rule. Pure.
 */
export function correspondentType(options: {
  /** The mailbox, calendar or sending account type it hangs under. */
  readonly parent: string;
  /** Absent: `correspondent`; a calendar's is `attendee`, a sending service's `recipient`. */
  readonly id?: string;
  /** Absent: the id and the id with an `s`. */
  readonly word?: ServiceWord;
  /**
   * The same address under two parents is two resources (a sending domain's lists decide who
   * it may write to): its ref is `<parent ref>:<address>` (`refUnderParent`), and a rule may
   * name the parent. Absent: the address alone is the ref, under a parent the account has
   * one of.
   */
  readonly underParent?: boolean;
  readonly narrative?: string;
}): ResourceType {
  const id = options.id ?? 'correspondent';
  return {
    id,
    word: options.word ?? { one: id, other: `${id}s` },
    parent: options.parent,
    nameWord: CORRESPONDENT_NAME_WORD,
    finding: 'named',
    correspondent: true,
    ...(options.underParent === true ? { refUnderParent: true } : {}),
    fields: [{ name: CORRESPONDENT_DOMAIN_FIELD, word: CORRESPONDENT_DOMAIN_FIELD }],
    ...(options.narrative === undefined ? {} : { narrative: options.narrative }),
  };
}

/**
 * One part of `action` on `type` per distinct address, each with its domain as a call field;
 * `{ declined }` naming the first value that is no address (the call cannot say who it
 * reaches, so it is not run). Pure.
 */
export function correspondentParts(
  type: string,
  action: string,
  values: readonly unknown[],
  /** The parent's ref, for a type made with `underParent`: each ref is `<parent>:<address>`. */
  parent?: string,
): { readonly parts: readonly Part[] } | { readonly declined: string } {
  const seen = new Set<string>();
  const parts: Part[] = [];
  for (const value of values) {
    const address = correspondentAddress(value);
    if (address === null) {
      const shown = typeof value === 'string' ? value.slice(0, 80) : typeof value;
      return { declined: `not an email address: ${shown}` };
    }
    if (seen.has(address)) continue;
    seen.add(address);
    parts.push({
      type,
      resource: parent === undefined ? address : `${parent}${QUALIFIED_REF_SEPARATOR}${address}`,
      action,
      fields: { [CORRESPONDENT_DOMAIN_FIELD]: correspondentDomain(address) },
    });
  }
  return { parts };
}
