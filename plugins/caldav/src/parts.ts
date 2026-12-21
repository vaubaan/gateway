/**
 * How the `caldav` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/caldav.md.
 *
 * Pure. The call is read once by `readCaldavCall`, the reader `classify` maps to slices and
 * `execute` resolves its calendar with. An account is one calendar home, the root, which no
 * call acts on; its calendars are under it, and under each calendar the attendees a write names.
 *
 *   list_calendars   caldav.read-calendars on every calendar of the mission
 *   list_events      caldav.read-events (+ caldav.read-wide-range past 31 days)
 *   get_event        caldav.read-events
 *   create_event     caldav.event-create
 *   update_event     caldav.event-change
 *   delete_event     caldav.event-delete
 *   + per person a write concerns, the account itself left out:
 *                    caldav.notify-attendee on the attendee
 *
 * Who a person is, a colleague, an approved contact or a stranger, the user's rules on the
 * attendee's address and domain say (decision A): no zone list. `execute` holds a change or a
 * deletion to the people the call names: the server's copy may concern nobody else.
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

import { readCaldavCall } from './classify.ts';
import { ATTENDEE_TYPE, CALDAV_PLUGIN_ID, CALENDAR_TYPE, TOOL } from './identity.ts';
import { caldavResourceTypes } from './resource-types.ts';

const a = (name: string) => `${CALDAV_PLUGIN_ID}.${name}`;

export const ACTION = {
  readCalendars: a('read-calendars'),
  readEvents: a('read-events'),
  readWideRange: a('read-wide-range'),
  eventCreate: a('event-create'),
  eventChange: a('event-change'),
  eventDelete: a('event-delete'),
  // On an attendee.
  notifyAttendee: a('notify-attendee'),
} as const;

export function partsOfCaldav(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  // The account's root, listed first by discovery: without it the tree is not the plugin's.
  if (rootResourceOf(resources, caldavResourceTypes) === undefined)
    return { declined: ROOT_UNKNOWN };
  const read = readCaldavCall(tool, args, resources);
  if ('denied' in read) return declinedOf(read);
  const { call } = read;
  const on = (calendar: string, action: string): Part => ({
    type: CALENDAR_TYPE,
    resource: calendar,
    action,
  });
  switch (call.kind) {
    case 'list-calendars':
      return { parts: call.calendars.map((ref) => on(ref, ACTION.readCalendars)) };
    case 'read-events':
      return {
        parts: [
          on(call.calendar, ACTION.readEvents),
          ...(call.wide ? [on(call.calendar, ACTION.readWideRange)] : []),
        ],
      };
    case 'read-event':
      return { parts: [on(call.calendar, ACTION.readEvents)] };
    case 'create':
    case 'change':
    case 'delete': {
      const main =
        call.kind === 'create'
          ? ACTION.eventCreate
          : call.kind === 'change'
            ? ACTION.eventChange
            : ACTION.eventDelete;
      const people = correspondentParts(
        ATTENDEE_TYPE,
        ACTION.notifyAttendee,
        call.people,
        call.calendar,
      );
      if ('declined' in people) return people;
      return { parts: [on(call.calendar, main), ...people.parts] };
    }
  }
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const caldavToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listCalendars]: [ACTION.readCalendars],
  [TOOL.listEvents]: [ACTION.readEvents, ACTION.readWideRange],
  [TOOL.getEvent]: [ACTION.readEvents],
  [TOOL.createEvent]: [ACTION.eventCreate, ACTION.notifyAttendee],
  [TOOL.updateEvent]: [ACTION.eventChange, ACTION.notifyAttendee],
  [TOOL.deleteEvent]: [ACTION.eventDelete, ACTION.notifyAttendee],
};
