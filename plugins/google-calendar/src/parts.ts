/**
 * How the `google-calendar` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/google-calendar.md.
 *
 * Pure. The call is read once by `readCalendarCall`, the reader `execute` sends from. An
 * account is one Google account, the root; its calendars are under it.
 *
 *   list_calendars                 account   google-calendar.calendar-list
 *   suggest_time                   account   google-calendar.free-busy-read
 *   list_events, search_events,    calendar  google-calendar.event-read
 *   get_event
 *   create_event                   calendar  google-calendar.event-create
 *   update_event                   calendar  google-calendar.event-change
 *   delete_event                   calendar  google-calendar.event-delete
 *   respond_to_event               calendar  google-calendar.event-respond
 *   + per person a create or an update invites (the account itself left out):
 *                                  attendee  google-calendar.invite
 *   + unless an update or a delete sets `sendUpdates: none`:
 *                                  calendar  google-calendar.notify-guests
 *
 * Who a guest is, inside the company or outside, a meeting room or a client, the user's rules on
 * the attendee's address and domain say (decision A): no zone list. Google emails the current
 * guests of a change or a cancellation, whom the gateway cannot see before the call: that is a
 * part of its own on the calendar.
 */

import {
  correspondentParts,
  declinedOf,
  ROOT_UNKNOWN,
  rootResourceOf,
  type Part,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readCalendarCall } from './call.ts';
import {
  ACCOUNT_TYPE,
  ATTENDEE_TYPE,
  BARE_TOOL,
  CALENDAR_TYPE,
  SERVICE_ID,
  TOOL,
} from './identity.ts';
import { googleCalendarResourceTypes } from './resource-types.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  // On the account.
  calendarList: a('calendar-list'),
  freeBusyRead: a('free-busy-read'),
  // On a calendar.
  eventRead: a('event-read'),
  eventCreate: a('event-create'),
  eventChange: a('event-change'),
  eventDelete: a('event-delete'),
  eventRespond: a('event-respond'),
  notifyGuests: a('notify-guests'),
  // On an attendee.
  invite: a('invite'),
} as const;

const MAIN_ACTION: Readonly<Record<string, string>> = {
  [BARE_TOOL.listEvents]: ACTION.eventRead,
  [BARE_TOOL.searchEvents]: ACTION.eventRead,
  [BARE_TOOL.getEvent]: ACTION.eventRead,
  [BARE_TOOL.createEvent]: ACTION.eventCreate,
  [BARE_TOOL.updateEvent]: ACTION.eventChange,
  [BARE_TOOL.deleteEvent]: ACTION.eventDelete,
  [BARE_TOOL.respondToEvent]: ACTION.eventRespond,
};

export function partsOfGoogleCalendar(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  // The account's root, listed first by discovery: without it the tree is not the plugin's.
  const root = rootResourceOf(resources, googleCalendarResourceTypes);
  if (root === undefined) return { declined: ROOT_UNKNOWN };
  const read = readCalendarCall(tool, args, resources);
  if ('denied' in read) return declinedOf(read);
  const { call } = read;
  if (call.kind === 'list-calendars' || call.bare === BARE_TOOL.suggestTime) {
    const action = call.kind === 'list-calendars' ? ACTION.calendarList : ACTION.freeBusyRead;
    return { parts: [{ type: ACCOUNT_TYPE, resource: root.ref, action }] };
  }
  const action = MAIN_ACTION[call.bare];
  if (action === undefined || call.calendar === null) {
    return { declined: `unknown tool '${tool}'` };
  }
  const on = (id: string): Part => ({ type: CALENDAR_TYPE, resource: call.calendar!, action: id });
  const guests = correspondentParts(ATTENDEE_TYPE, ACTION.invite, call.invited, call.calendar);
  if ('declined' in guests) return guests;
  const parts: Part[] = [on(action), ...guests.parts];
  if (call.notifiesGuests) parts.push(on(ACTION.notifyGuests));
  return { parts };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const googleCalendarToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listCalendars]: [ACTION.calendarList],
  [TOOL.suggestTime]: [ACTION.freeBusyRead],
  [TOOL.listEvents]: [ACTION.eventRead],
  [TOOL.searchEvents]: [ACTION.eventRead],
  [TOOL.getEvent]: [ACTION.eventRead],
  [TOOL.createEvent]: [ACTION.eventCreate, ACTION.invite],
  [TOOL.updateEvent]: [ACTION.eventChange, ACTION.invite, ACTION.notifyGuests],
  [TOOL.deleteEvent]: [ACTION.eventDelete, ACTION.notifyGuests],
  [TOOL.respondToEvent]: [ACTION.eventRespond],
};
