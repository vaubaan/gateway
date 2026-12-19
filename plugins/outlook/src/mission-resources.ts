/**
 * The Outlook resources of a mission a call reaches: its mailboxes, its calendars, the one a
 * `mailbox` or `calendar` argument names, and the zoning a calendar tool reads. Pure; read
 * by `call.ts` (handbook docs/handbook/services/outlook.md).
 */
import type { Resource } from '@vaubaan/plugin-sdk';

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
import { readMailboxMetadata, type MailboxMetadata } from './zones.ts';

export const NO_MAILBOX = 'no Outlook mailbox is a resource of this mission.';
/** A calendar tool on a mission holding no calendar of the account (a mail-only mission). */
export const NO_CALENDAR = 'no calendar of this Outlook account is in this mission.';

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
 * The mission's calendar a `calendar` value names: `default` is the one discovery marked
 * default (`metadata.default`), an id one of the mission's calendars. Refused when the
 * mission holds no calendar (P715 §2.1: a mail-only mission never reaches the default
 * calendar), or not the one named: a call never acts on a calendar it holds no label of.
 */
export function resolveCalendar(
  calendar: string,
  resources: readonly Resource[],
): { readonly calendar: Resource } | { readonly denied: string } {
  const calendars = calendarsOf(resources);
  if (calendars.length === 0) return { denied: NO_CALENDAR };
  const found =
    calendar === DEFAULT_CALENDAR
      ? calendars.find((r) => r.metadata?.default === true)
      : calendars.find((r) => r.ref === calendar);
  if (found !== undefined) return { calendar: found };
  return calendar === DEFAULT_CALENDAR
    ? {
        denied: `${CALENDAR_ARGUMENT}: the default calendar is not in this mission; name a calendar id from ${TOOL.listCalendars}.`,
      }
    : {
        denied: `${CALENDAR_ARGUMENT}: '${calendar.slice(0, 80)}' is not a calendar of this mission.`,
      };
}

/** The mailbox a `mailbox` argument names, when it is one of the mission's. */
export function resolveMailbox(
  value: unknown,
  resources: readonly Resource[],
): { readonly mailbox: Resource } | { readonly denied: string } {
  const mailboxes = mailboxesOf(resources);
  if (mailboxes.length === 0) return { denied: NO_MAILBOX };
  if (value === undefined) {
    const [only] = mailboxes;
    if (mailboxes.length === 1 && only !== undefined) return { mailbox: only };
    return { denied: `${MAILBOX_ARGUMENT}: this mission has several mailboxes; name one.` };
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
  const mailbox = mailboxes.find((m) => m.ref === ref);
  if (!mailbox) {
    return {
      denied: `${MAILBOX_ARGUMENT}: '${ref.slice(0, 80)}' is not a mailbox of this mission.`,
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
  const [mailbox] = mailboxesOf(resources);
  if (mailbox === undefined) return own;
  const account = readMailboxMetadata(mailbox);
  return {
    ...own,
    account_email: own.account_email ?? account.account_email,
    internal_domains: [...new Set([...own.internal_domains, ...account.internal_domains])],
  };
}
