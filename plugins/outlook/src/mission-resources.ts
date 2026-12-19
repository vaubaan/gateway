/**
 * The Outlook resources of a mission a call reaches: its mailboxes, its calendars, the one a
 * `mailbox` or `calendar` argument names, and the zoning a calendar tool reads. Pure; read
 * by `call.ts` (handbook docs/handbook/services/outlook.md).
 */
import { rootResourceOf, type Resource } from '@vaubaan/plugin-sdk';

import { parseAddress } from './address.ts';
import { mailboxRefOf } from './identifiers.ts';
import {
  ACCOUNT_TYPE,
  CALENDAR_ARGUMENT,
  CALENDAR_TYPE,
  DEFAULT_CALENDAR,
  MAILBOX_ARGUMENT,
  SERVICE_ID,
  TOOL,
} from './identity.ts';
import { outlookResourceTypes } from './resource-types.ts';
import { readMailboxMetadata, type MailboxMetadata } from './zones.ts';

/** Where the agent finds the mailboxes it may name: its mission, Outlook lists none. */
const MAILBOX_HINT = "The mission's catalog (/mcp/catalog) lists the mailboxes you can name.";
/** Where the agent finds the calendars it may name: the list answers within the mission. */
const CALENDAR_HINT = `${TOOL.listCalendars} lists the ones you can name.`;

/** A call naming no mailbox, on an account whose root carries no address (discovered before). */
export const MAILBOX_MISSING = `${MAILBOX_ARGUMENT}: argument missing; name one with ${MAILBOX_ARGUMENT} (its address). ${MAILBOX_HINT}`;
/** An event tool naming no calendar: never the default one by default. */
export const CALENDAR_MISSING = `${CALENDAR_ARGUMENT}: argument missing; name one with ${CALENDAR_ARGUMENT} (a calendar id, or "default"). ${CALENDAR_HINT}`;

/**
 * What the account's root carries (discovery, `accountResource`): read from the root alone,
 * never off another resource of the list (handbook outlook, "From the root, yes; from the
 * list, no"). `null` on a root discovered before it carried them.
 */
function rootFact(resources: readonly Resource[], key: string): string | null {
  const value = rootResourceOf(resources, outlookResourceTypes)?.metadata?.[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The account's own address, from its root. */
export function rootAddressOf(resources: readonly Resource[]): string | null {
  return rootFact(resources, 'account_email')?.toLowerCase() ?? null;
}

/** The account's one mailbox (`/me`), named from the root's address; never "the only one". */
export function accountMailboxOf(resources: readonly Resource[]): Resource | undefined {
  const address = rootAddressOf(resources);
  if (address === null) return undefined;
  const ref = mailboxRefOf(address);
  return mailboxesOf(resources).find((m) => m.ref === ref);
}

/** The mission's Outlook mailboxes. */
export function mailboxesOf(resources: readonly Resource[]): Resource[] {
  // A calendar is a resource of its own (level `calendar`), never a mailbox; nor is the root.
  return resources.filter(
    (r) =>
      r.service === SERVICE_ID &&
      r.level !== 'calendar' &&
      r.type !== CALENDAR_TYPE &&
      r.type !== ACCOUNT_TYPE,
  );
}

/** The mission's calendars of the account (level `calendar`). */
export function calendarsOf(resources: readonly Resource[]): Resource[] {
  return resources.filter(
    (r) => r.service === SERVICE_ID && (r.level === 'calendar' || r.type === CALENDAR_TYPE),
  );
}

/**
 * The calendar a `calendar` value names, among the resources given: `default` is the one the
 * root names (`default_calendar`, written by discovery), an id one of the calendars given. A
 * refusal names no calendar, counts none, and never says which calendar `default` is.
 */
export function resolveCalendar(
  calendar: string,
  resources: readonly Resource[],
): { readonly calendar: Resource } | { readonly denied: string } {
  const ref = calendar === DEFAULT_CALENDAR ? rootFact(resources, 'default_calendar') : calendar;
  const found = ref === null ? undefined : calendarsOf(resources).find((r) => r.ref === ref);
  if (found !== undefined) return { calendar: found };
  return {
    denied: `${CALENDAR_ARGUMENT}: '${calendar.slice(0, 80)}' is not a known calendar; name one with ${CALENDAR_ARGUMENT}. ${CALENDAR_HINT}`,
  };
}

/**
 * The mailbox a `mailbox` argument names, among the resources given; omitted, the account's
 * one mailbox, named from the root (`accountMailboxOf`). A refusal names no mailbox and
 * counts none.
 */
export function resolveMailbox(
  value: unknown,
  resources: readonly Resource[],
): { readonly mailbox: Resource } | { readonly denied: string } {
  if (value === undefined) {
    const own = accountMailboxOf(resources);
    return own ? { mailbox: own } : { denied: MAILBOX_MISSING };
  }
  if (typeof value !== 'string') return { denied: `${MAILBOX_ARGUMENT}: expected a string.` };
  let ref = value;
  if (value.includes('@')) {
    const address = parseAddress(value);
    if (address === null) {
      return { denied: `${MAILBOX_ARGUMENT}: expected a mailbox ref or exactly one address.` };
    }
    ref = mailboxRefOf(address.address);
  }
  const mailbox = mailboxesOf(resources).find((m) => m.ref === ref);
  if (!mailbox) {
    return {
      denied: `${MAILBOX_ARGUMENT}: '${ref.slice(0, 80)}' is not a known mailbox; name one with ${MAILBOX_ARGUMENT}. ${MAILBOX_HINT}`,
    };
  }
  return { mailbox };
}

/**
 * The zoning a calendar tool reads: its calendar's, with what the mission's mailbox holds of
 * the account added (its address when the calendar has none, its internal domains joined).
 * A calendar stored before discovery wrote the account on it (gateway 2.0.0-alpha.50 and
 * earlier) carries neither, and its calls were zoned on the mailbox then, owner edits
 * included: they still are, so no stored calendar zones its guests narrower than before.
 */
export function calendarZoning(
  calendar: Resource | undefined,
  resources: readonly Resource[],
): MailboxMetadata {
  const own = readMailboxMetadata(calendar ?? { service: SERVICE_ID, ref: '', displayName: '' });
  const mailbox = accountMailboxOf(resources);
  if (mailbox === undefined) {
    return { ...own, account_email: own.account_email ?? rootAddressOf(resources) };
  }
  const account = readMailboxMetadata(mailbox);
  return {
    ...own,
    account_email: own.account_email ?? account.account_email,
    internal_domains: [...new Set([...own.internal_domains, ...account.internal_domains])],
  };
}
