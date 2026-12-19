/**
 * Representative calls of every tool of the `google-calendar` service
 * (`ServicePlugin.examples`) : the samples the plugin's tests run through the
 * kit (catalog coverage, identifier proof) and the site classifies when it
 * builds (ADR plugin-contract-and-credential-spec, amendment 2026-11-05). Two
 * calendars, the primary one of a Workspace account and a team calendar; ids
 * follow the shapes of Google's documentation.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, CALENDAR_TYPE, SERVICE_ID, TOOL } from './identity.ts';

export const PRIMARY_ID = 'alice@acme.example';
export const PRIMARY = 'alice~acme.example';
export const TEAM_ID = 'c_0123abcd@group.calendar.google.com';
export const TEAM = 'c_0123abcd~group.calendar.google.com';
export const OTHER = 'bob~acme.example';
export const EVENT = '7kd8h3j2l1m0n9b8v7c6x5z4a3';

const zoning = { account_email: PRIMARY_ID, internal_domains: ['acme.example'] };

/** The root (SDK 6): the Google account, named by its address. */
export const EXAMPLE_ACCOUNT: Resource = {
  service: SERVICE_ID,
  ref: PRIMARY_ID,
  displayName: PRIMARY_ID,
  type: ACCOUNT_TYPE,
};
/** The primary calendar of a Workspace account. */
export const EXAMPLE_PRIMARY: Resource = {
  service: SERVICE_ID,
  ref: PRIMARY,
  displayName: 'Alice',
  type: CALENDAR_TYPE,
  parent: PRIMARY_ID,
  metadata: { primary: true, access_role: 'owner', ...zoning },
};
/** A team calendar of the same account. */
export const EXAMPLE_TEAM: Resource = {
  service: SERVICE_ID,
  ref: TEAM,
  displayName: 'Team',
  type: CALENDAR_TYPE,
  parent: PRIMARY_ID,
  metadata: { primary: false, access_role: 'writer', ...zoning },
};

const at = { startTime: '2026-11-03T10:00:00Z', endTime: '2026-11-03T11:00:00Z' };
const range = { timeMin: '2026-11-03T08:00:00Z', timeMax: '2026-11-03T18:00:00Z' };

export const googleCalendarExamples: ToolSamples = samplesOn(
  [EXAMPLE_ACCOUNT, EXAMPLE_PRIMARY, EXAMPLE_TEAM],
  {
    [TOOL.listCalendars]: [{ args: {} }],
    [TOOL.listEvents]: [
      { args: { calendarId: TEAM, ...range, orderBy: 'startTime', maxResults: 10 } },
      { args: { calendarId: OTHER }, expectDenied: true },
      // No calendar named: never the primary one by default.
      { args: { ...range }, expectDenied: true },
    ],
    [TOOL.searchEvents]: [{ args: { calendarId: 'primary', q: 'quarterly review' } }],
    [TOOL.getEvent]: [{ args: { calendarId: PRIMARY_ID, eventId: EVENT } }],
    [TOOL.suggestTime]: [
      { args: { attendeeEmails: ['bob@acme.example'], ...range, durationMinutes: 30 } },
    ],
    [TOOL.createEvent]: [
      { args: { calendarId: 'primary', summary: 'Focus', ...at } },
      {
        args: {
          calendarId: PRIMARY,
          summary: 'Sync',
          ...at,
          attendees: [{ email: 'bob@acme.example' }, { email: 'carol@customer.example' }],
        },
      },
    ],
    [TOOL.updateEvent]: [
      { args: { calendarId: 'primary', eventId: EVENT, summary: 'Sync (moved)', ...at } },
      { args: { eventId: EVENT, calendarId: TEAM, location: 'Room 2', sendUpdates: 'none' } },
      {
        args: {
          calendarId: 'primary',
          eventId: EVENT,
          addedAttendees: [{ email: 'dan@acme.example' }, { email: 'erin@customer.example' }],
        },
      },
    ],
    [TOOL.deleteEvent]: [
      { args: { calendarId: 'primary', eventId: EVENT, sendUpdates: 'none' } },
      // Google emails the event's guests of the cancellation.
      { args: { calendarId: PRIMARY, eventId: EVENT } },
    ],
    [TOOL.respondToEvent]: [
      { args: { calendarId: 'primary', eventId: EVENT, responseStatus: 'accepted' } },
    ],
  },
);
