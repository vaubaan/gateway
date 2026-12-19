/**
 * The demo data and use cases of the `google-calendar` plugin (SDK 6, `definePluginDemo`):
 * what the test kit replays to size the default limits (risk model §4.6). Invented: Nora, who
 * leads sales at a small furniture maker, her primary calendar and the sales team's calendar;
 * no real person or company.
 *
 * A busy day is a heavy day of one assistant agent on her account: the agenda looked at
 * through the day, meetings set with colleagues and clients, meetings moved, invitations
 * answered, focus time blocked, now and then a meeting cancelled.
 *
 * Every person or meeting room invited is an attendee the call names (decision A). The calendars
 * carry what discovery writes on them (the account's address, its internal domain), not the
 * primary mark: every call names its calendar.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, CALENDAR_TYPE, TOOL } from './identity.ts';

const ACCOUNT = 'nora@fernwood.example';
const PRIMARY = 'nora~fernwood.example';
const SALES = 'c_sales01~group.calendar.google.com';
const ROOM = 'c_room-oak@resource.calendar.google.com';
const CLIENT = 'jules@maison-arlo.example';
const EVENT = 'a1b2c3d4e5f6g7h8i9j0k1l2m3';
// What discovery writes on each calendar (`execute.ts`).
const ZONING = { account_email: ACCOUNT, internal_domains: ['fernwood.example'] };
const at = { startTime: '2026-12-21T10:00:00Z', endTime: '2026-12-21T11:00:00Z' };
const range = { timeMin: '2026-12-21T08:00:00Z', timeMax: '2026-12-21T18:00:00Z' };

export const googleCalendarDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT, name: ACCOUNT },
    { type: CALENDAR_TYPE, ref: PRIMARY, name: 'Nora', parent: ACCOUNT, metadata: ZONING },
    { type: CALENDAR_TYPE, ref: SALES, name: 'Sales team', parent: ACCOUNT, metadata: ZONING },
  ],
  useCases: [
    {
      id: 'look-at-the-agenda',
      title: "Look at today's agenda and the team's",
      runsPerBusyDay: 5,
      calls: [
        { tool: TOOL.listCalendars, args: {} },
        { tool: TOOL.listEvents, args: { calendarId: PRIMARY, ...range } },
        { tool: TOOL.listEvents, args: { calendarId: SALES, ...range } },
      ],
    },
    {
      id: 'book-a-room-for-the-team',
      title: 'Find a time and set a meeting in a room on the team calendar',
      runsPerBusyDay: 4,
      calls: [
        {
          tool: TOOL.suggestTime,
          args: { attendeeEmails: [ROOM], ...range, durationMinutes: 60 },
        },
        {
          tool: TOOL.createEvent,
          args: {
            calendarId: SALES,
            summary: 'Pipeline review',
            ...at,
            attendees: [{ email: ROOM }],
          },
        },
      ],
    },
    {
      id: 'meet-a-client',
      title: 'Find a time with a client and send the invitation',
      runsPerBusyDay: 3,
      calls: [
        {
          tool: TOOL.suggestTime,
          args: { attendeeEmails: [CLIENT], ...range, durationMinutes: 30 },
        },
        {
          tool: TOOL.createEvent,
          args: {
            calendarId: PRIMARY,
            summary: 'Maison Arlo — samples',
            ...at,
            attendees: [{ email: CLIENT }],
          },
        },
      ],
    },
    {
      id: 'move-a-meeting',
      title: 'Move a meeting and let its guests know',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.getEvent, args: { calendarId: PRIMARY, eventId: EVENT } },
        { tool: TOOL.updateEvent, args: { calendarId: PRIMARY, eventId: EVENT, ...at } },
      ],
    },
    {
      id: 'add-a-guest',
      title: 'Add a client to a meeting already set',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getEvent, args: { calendarId: PRIMARY, eventId: EVENT } },
        {
          tool: TOOL.updateEvent,
          args: { calendarId: PRIMARY, eventId: EVENT, addedAttendees: [{ email: CLIENT }] },
        },
      ],
    },
    {
      id: 'answer-invitations',
      title: 'Find a pending invitation and answer it',
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.searchEvents, args: { calendarId: PRIMARY, q: 'invitation' } },
        {
          tool: TOOL.respondToEvent,
          args: { calendarId: PRIMARY, eventId: EVENT, responseStatus: 'accepted' },
        },
      ],
    },
    {
      id: 'block-focus-time',
      title: 'Block focus time',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.createEvent, args: { calendarId: PRIMARY, summary: 'Focus: quotes', ...at } },
      ],
    },
    {
      id: 'cancel-a-meeting',
      title: 'Cancel a meeting and let its guests know',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getEvent, args: { calendarId: PRIMARY, eventId: EVENT } },
        { tool: TOOL.deleteEvent, args: { calendarId: PRIMARY, eventId: EVENT } },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default googleCalendarDemo;
