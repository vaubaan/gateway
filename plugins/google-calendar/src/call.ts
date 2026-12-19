/**
 * The one reader of a `google-calendar` call, for `classify` and `execute`
 * alike.
 *
 * Handbook : docs/handbook/services/google-calendar.md.
 * ADR      : docs/decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md ;
 *            docs/decisions/google-calendar-through-an-oauth-broker.md.
 *
 * `readCalendarCall(tool, args, resources)` checks the tool, the closed
 * argument surface, the calendar (one of the mission), the event id through
 * its grammar, every attendee address, the type, enum and bounds of every
 * other argument, and the rules that tie arguments together; it returns what
 * the executor sends — the arguments it read, `calendarId` written as the
 * calendar's id — with what the classifier needs: the zones of the people
 * invited and whether Google will email the guests. Or the sentence refusing
 * the call. Pure: no network, no credential, no clock.
 */

import {
  argumentTypeIssue,
  declaredArgumentsOf,
  type Resource,
  rootResourceOf,
  undeclaredArgumentDenial,
} from '@vaubaan/plugin-sdk';

import { calendarIdOf, calendarRefFromArgument, eventId, parseAddress } from './identifiers.ts';
import { googleCalendarResourceTypes } from './resource-types.ts';
import {
  ACCOUNT_TYPE,
  ADDRESS_LIST_ARGUMENTS,
  ATTENDEE_FIELDS,
  ATTENDEE_OBJECTS_ARGUMENT,
  BARE_TOOL,
  CALENDAR_ARGUMENT,
  DEFAULT_SEND_UPDATES,
  EVENT_ARGUMENT,
  NO_NOTIFICATION,
  NOTIFICATION_ARGUMENT,
  PRIMARY_KEYWORD,
  SERVICE_ID,
  TOOL,
  TOOL_PREFIX,
} from './identity.ts';
import { MAX_FREE_BUSY_PEOPLE, googleCalendarTools } from './tools.ts';

type Args = Readonly<Record<string, unknown>>;

/** Who a call invites, by zone. */
export type GuestZone = 'internal' | 'external';

export type CalendarCall =
  /** Answered by the gateway from the mission's calendars. */
  | { readonly kind: 'list-calendars'; readonly calendars: readonly Resource[] }
  | {
      readonly kind: 'forward';
      readonly tool: string;
      /** The tool name without its prefix (`get_event`). */
      readonly bare: string;
      /** The calendar ref, `null` for a tool that names no calendar (`suggest_time`). */
      readonly calendar: string | null;
      /** The event the call names, `null` when it names none. */
      readonly event: string | null;
      /** The zones of the people the call invites, each once (the 5.x classifier's). */
      readonly guests: readonly GuestZone[];
      /** The addresses the call invites, lower-cased, the account itself left out (SDK 6). */
      readonly invited: readonly string[];
      /** Whether Google will email the event's current guests (a change or a deletion). */
      readonly notifiesGuests: boolean;
      /**
       * The arguments read: attendee addresses lower-cased, `calendarId` the
       * calendar's id (absent for `suggest_time`), `sendUpdates` filled with
       * its default where the tool takes one.
       */
      readonly arguments: Readonly<Record<string, unknown>>;
    };

export type CalendarCallOutcome = { readonly call: CalendarCall } | { readonly denied: string };

const DECLARATION_OF = new Map(googleCalendarTools.map((t) => [t.name, t] as const));
const DECLARED_ARGUMENTS = declaredArgumentsOf(googleCalendarTools);

/** Domains whose addresses are the company's own meeting rooms and resources. */
const RESOURCE_DOMAIN = 'resource.calendar.google.com';

/** A date of an all-day event (`2026-11-03`). */
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The mission's Google calendars, in mission order; never the root, the Google account (SDK 6). */
export function calendarsOf(resources: readonly Resource[]): Resource[] {
  return resources.filter((r) => r.service === SERVICE_ID && r.type !== ACCOUNT_TYPE);
}

/** Where the agent finds the calendars it may name: the list answers within the mission. */
const LIST_HINT = `${TOOL.listCalendars} lists the ones you can name.`;

/** The refusal of a call that names no calendar: never the primary one by default. */
export const CALENDAR_MISSING = `${CALENDAR_ARGUMENT}: argument missing; name one with ${CALENDAR_ARGUMENT} (its id, or 'primary'). ${LIST_HINT}`;

/**
 * The calendar 'primary' names: the account's own, whose id is the address of the account's
 * root. Read from the root alone, never from the other calendars' facts; `undefined` when the
 * root is not among the resources or that calendar is not.
 */
function primaryOf(resources: readonly Resource[]): Resource | undefined {
  const root = rootResourceOf(resources, googleCalendarResourceTypes);
  const ref = root === undefined ? null : calendarRefFromArgument(root.ref);
  return ref === null ? undefined : calendarsOf(resources).find((c) => c.ref === ref);
}

/**
 * The calendar a `calendarId` argument names, among the resources given: required, never
 * deduced (not the primary one, not the only one), and a refusal names no calendar, counts
 * none, and never says which calendar 'primary' is (handbook plugin-sdk-6-porting, "What a
 * refusal of parts() says").
 */
export function resolveCalendar(
  value: unknown,
  resources: readonly Resource[],
): { readonly calendar: Resource } | { readonly denied: string } {
  if (value === undefined) return { denied: CALENDAR_MISSING };
  const unknown = (given: string) => ({
    denied: `${CALENDAR_ARGUMENT}: '${given}' is not a known calendar; name one with ${CALENDAR_ARGUMENT}. ${LIST_HINT}`,
  });
  if (value === PRIMARY_KEYWORD) {
    const primary = primaryOf(resources);
    return primary ? { calendar: primary } : unknown(PRIMARY_KEYWORD);
  }
  const ref = calendarRefFromArgument(value);
  if (ref === null) {
    return {
      denied: `${CALENDAR_ARGUMENT}: expected a calendar ref (alice~acme.com), a calendar id (alice@acme.com) or 'primary'. ${LIST_HINT}`,
    };
  }
  const calendar = calendarsOf(resources).find((c) => c.ref === ref);
  return calendar ? { calendar } : unknown(ref);
}

/** The lists a calendar's zoning reads (owner-edited `metadata`). */
interface Zoning {
  readonly internalDomains: readonly string[];
  readonly accountEmail: string | null;
}

function zoningOf(calendar: Resource): Zoning {
  const md = calendar.metadata ?? {};
  const domains = Array.isArray(md.internal_domains)
    ? md.internal_domains
        .filter((d): d is string => typeof d === 'string')
        .map((d) => d.toLowerCase())
    : [];
  const account = typeof md.account_email === 'string' ? md.account_email.toLowerCase() : null;
  return { internalDomains: domains, accountEmail: account };
}

/**
 * The zone of one person: `null` for the account itself (inviting oneself
 * reaches nobody), `internal` for an internal domain of the calendar or a
 * meeting room, `external` otherwise.
 */
export function zoneOf(address: string, domain: string, zoning: Zoning): GuestZone | null {
  if (zoning.accountEmail !== null && address === zoning.accountEmail) return null;
  if (domain === RESOURCE_DOMAIN || domain.endsWith(`.${RESOURCE_DOMAIN}`)) return 'internal';
  return zoning.internalDomains.includes(domain) ? 'internal' : 'external';
}

/** The attendees of a create or an update: each an object with exactly one parseable `email`. */
function readAttendees(
  name: string,
  value: unknown,
  zoning: Zoning,
):
  | { readonly attendees: unknown[]; readonly zones: Set<GuestZone>; readonly invited: string[] }
  | { readonly denied: string } {
  if (!Array.isArray(value)) return { denied: `${name}: expected a list of attendees.` };
  const zones = new Set<GuestZone>();
  const attendees: unknown[] = [];
  const invited: string[] = [];
  for (const [i, raw] of value.entries()) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return { denied: `${name}[${i}]: expected an attendee object { email }.` };
    }
    const attendee = raw as Record<string, unknown>;
    const extra = Object.keys(attendee).filter((k) => !ATTENDEE_FIELDS.has(k));
    if (extra.length > 0) {
      return {
        denied: `${name}[${i}]: ${extra.join(', ')} not accepted; an attendee is { email, displayName, optional }.`,
      };
    }
    const parsed = parseAddress(attendee.email);
    if (!parsed) return { denied: `${name}[${i}].email: expected exactly one email address.` };
    if (attendee.displayName !== undefined && typeof attendee.displayName !== 'string') {
      return { denied: `${name}[${i}].displayName: expected a string.` };
    }
    if (attendee.optional !== undefined && typeof attendee.optional !== 'boolean') {
      return { denied: `${name}[${i}].optional: expected true or false.` };
    }
    const zone = zoneOf(parsed.address, parsed.domain, zoning);
    if (zone) {
      zones.add(zone);
      invited.push(parsed.address);
    }
    attendees.push({ ...attendee, email: parsed.address });
  }
  return { attendees, zones, invited };
}

/** A list of addresses, each exactly one (`removedAttendeeEmails`, `attendeeEmails`). */
function readAddresses(name: string, value: unknown): string[] | { readonly denied: string } {
  if (!Array.isArray(value)) return { denied: `${name}: expected a list of email addresses.` };
  const out: string[] = [];
  for (const [i, raw] of value.entries()) {
    const parsed = parseAddress(raw);
    if (!parsed) return { denied: `${name}[${i}]: expected exactly one email address.` };
    if (!out.includes(parsed.address)) out.push(parsed.address);
  }
  return out;
}

/** An instant of RFC3339 with an offset, as milliseconds, or `null`. */
export function instantOf(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i.test(value)) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** The rules that tie arguments of one tool together; `null` when they hold. */
function crossIssue(bare: string, args: Args): string | null {
  switch (bare) {
    case BARE_TOOL.listEvents:
      if (args.singleEvents === false && args.orderBy === 'startTime') {
        return 'orderBy: startTime needs singleEvents; with singleEvents false, give orderBy updated or no order.';
      }
      return null;
    case BARE_TOOL.suggestTime: {
      const from = instantOf(args.timeMin);
      const to = instantOf(args.timeMax);
      if (from === null || to === null) {
        return 'timeMin, timeMax: expected RFC3339 instants with an offset (2026-11-03T09:00:00Z).';
      }
      if (to <= from) return 'timeMax: must be after timeMin.';
      const people = Array.isArray(args.attendeeEmails) ? args.attendeeEmails.length : 0;
      if (people === 0 || people > MAX_FREE_BUSY_PEOPLE) {
        return `attendeeEmails: 1 to ${MAX_FREE_BUSY_PEOPLE} addresses.`;
      }
      return null;
    }
    case BARE_TOOL.createEvent:
    case BARE_TOOL.updateEvent: {
      const hasStart = args.startTime !== undefined;
      if (hasStart !== (args.endTime !== undefined)) {
        return 'startTime, endTime: give both or neither.';
      }
      if (args.allDay !== undefined && !hasStart) {
        return 'allDay: give startTime and endTime with it.';
      }
      if (hasStart && args.allDay === true) {
        if (!DATE.test(String(args.startTime)) || !DATE.test(String(args.endTime))) {
          return 'startTime, endTime: dates (2026-11-03) for an all-day event.';
        }
      }
      return null;
    }
    default:
      return null;
  }
}

/** The one reader of a call. Every refusal is a sentence the agent can act on. */
export function readCalendarCall(
  tool: string,
  args: Args,
  resources: readonly Resource[],
): CalendarCallOutcome {
  const declaration = DECLARATION_OF.get(tool);
  if (!declaration) return { denied: `unknown tool '${tool}'` };
  const undeclared = undeclaredArgumentDenial(DECLARED_ARGUMENTS, tool, args);
  if (undeclared !== null) return { denied: undeclared };

  if (tool === TOOL.listCalendars) {
    // On the root: an account holding none lists none, the refusal tells nothing.
    return { call: { kind: 'list-calendars', calendars: calendarsOf(resources) } };
  }

  const bare = tool.slice(TOOL_PREFIX.length);
  const properties = declaration.inputSchema.properties ?? {};
  const locatesCalendar = CALENDAR_ARGUMENT in properties;

  let calendar: Resource | null = null;
  if (locatesCalendar) {
    const resolved = resolveCalendar(args[CALENDAR_ARGUMENT], resources);
    if ('denied' in resolved) return resolved;
    calendar = resolved.calendar;
  }
  const zoning = calendar ? zoningOf(calendar) : { internalDomains: [], accountEmail: null };

  const forwarded: Record<string, unknown> = {};
  let event: string | null = null;
  const guests = new Set<GuestZone>();
  const invited: string[] = [];
  for (const [name, schema] of Object.entries(properties)) {
    const value = args[name];
    if (value === undefined) {
      if (declaration.inputSchema.required?.includes(name)) {
        return { denied: `${name}: required by '${tool}'.` };
      }
      continue;
    }
    if (name === CALENDAR_ARGUMENT) continue;
    if (name === EVENT_ARGUMENT) {
      event = eventId(value);
      if (event === null) return { denied: `${EVENT_ARGUMENT}: expected a Google event id.` };
      forwarded[name] = event;
      continue;
    }
    if (name === ATTENDEE_OBJECTS_ARGUMENT[bare]) {
      const read = readAttendees(name, value, zoning);
      if ('denied' in read) return read;
      read.zones.forEach((z) => guests.add(z));
      invited.push(...read.invited);
      forwarded[name] = read.attendees;
      continue;
    }
    if (ADDRESS_LIST_ARGUMENTS.has(name)) {
      const read = readAddresses(name, value);
      if (!Array.isArray(read)) return read;
      forwarded[name] = read;
      continue;
    }
    const issue = argumentTypeIssue(name, schema, value);
    if (issue !== null) return { denied: issue };
    forwarded[name] = value;
  }
  const cross = crossIssue(bare, forwarded);
  if (cross !== null) return { denied: cross };

  if (calendar !== null) {
    const id = calendarIdOf(calendar.ref);
    if (id === null) return { denied: `${CALENDAR_ARGUMENT}: the calendar ref is malformed.` };
    forwarded[CALENDAR_ARGUMENT] = id;
  }
  const byDefault = DEFAULT_SEND_UPDATES[bare];
  if (byDefault !== undefined && forwarded[NOTIFICATION_ARGUMENT] === undefined) {
    forwarded[NOTIFICATION_ARGUMENT] = byDefault;
  }

  const changesOrDeletes = bare === BARE_TOOL.updateEvent || bare === BARE_TOOL.deleteEvent;
  const notifiesGuests = changesOrDeletes && forwarded[NOTIFICATION_ARGUMENT] !== NO_NOTIFICATION;

  return {
    call: {
      kind: 'forward',
      tool,
      bare,
      calendar: calendar?.ref ?? null,
      event,
      guests: [...guests].sort(),
      invited,
      notifiesGuests,
      arguments: forwarded,
    },
  };
}
