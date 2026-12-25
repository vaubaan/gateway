/**
 * The `google-calendar` plugin in SDK 6 (ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): the Google account as the root, its
 * calendars under it, the attendees under each calendar; the porting table and the zone
 * conversion; the use cases replayed on the demo data under the
 * default limits. A wrong split is a security hole (risk model §7): the cases below are the
 * ones a review asks for.
 */
import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import {
  assertPartsCoverage,
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertUseCases,
  demoResources,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import googleCalendarDemo from '../../src/demo.ts';
import googleCalendarPlugin, {
  ACTION,
  EXAMPLE_ACCOUNT,
  EXAMPLE_PRIMARY,
  EXAMPLE_TEAM,
  partsOfGoogleCalendar,
  TOOL,
} from '../../src/index.ts';
import { context } from './fixtures.ts';

const resources = [EXAMPLE_ACCOUNT, EXAMPLE_PRIMARY, EXAMPLE_TEAM];
const ACCOUNT = 'alice@acme.example';
const PRIMARY = 'alice~acme.example';
const EVENT = '7kd8h3j2l1m0n9b8v7c6x5z4a3';
const at = { startTime: '2026-11-03T10:00:00Z', endTime: '2026-11-03T11:00:00Z' };
const parts = (tool: string, args: Record<string, unknown>, on = resources) => {
  const outcome = partsOfGoogleCalendar(tool, args, on);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};

/** The reason parts declines a call with, and that execute answers it with that reason, sending nothing. */
const declinedBoth = async (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfGoogleCalendar(tool, args, resources);
  if (!('declined' in outcome)) throw new Error(`${tool}: split, expected a decline`);
  const fetch = mockFetch([]);
  const result = await googleCalendarPlugin.execute(context(fetch, resources), tool, args);
  expect(fetch.calls, tool).toHaveLength(0);
  expect(result.isError, tool).toBe(true);
  expect((result.content[0] as { text: string }).text, tool).toBe(outcome.declined);
  return outcome.declined;
};

describe('google-calendar in SDK 6', () => {
  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(googleCalendarPlugin, googleCalendarDemo);
  });

  it("sends the account's own address to self by a default rule, no built-in correspondent", () => {
    for (const id of ['attendee']) {
      expect(googleCalendarPlugin.resourceTypes?.find((t) => t.id === id)?.defaultRules).toEqual([
        {
          label: 'self',
          operator: 'and',
          when: [{ field: 'name', from: { metadata: 'account_email' } }],
        },
      ]);
    }
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(googleCalendarPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(googleCalendarPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(googleCalendarPlugin)).not.toThrow();
  });

  it('replays its use cases on its demo data, every action reached, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(googleCalendarPlugin, googleCalendarDemo);
    expect(demoResources(googleCalendarPlugin, googleCalendarDemo)).toHaveLength(3);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('lists the calendars and reads free/busy on the account, and refuses without its root', () => {
    expect(parts(TOOL.listCalendars, {})).toEqual([
      { type: 'account', resource: ACCOUNT, action: ACTION.calendarList },
    ]);
    expect(
      parts(TOOL.suggestTime, {
        attendeeEmails: ['bob@acme.example'],
        timeMin: '2026-11-03T08:00:00Z',
        timeMax: '2026-11-03T18:00:00Z',
        durationMinutes: 30,
      }),
    ).toEqual([{ type: 'account', resource: ACCOUNT, action: ACTION.freeBusyRead }]);
    expect(partsOfGoogleCalendar(TOOL.listCalendars, {}, [EXAMPLE_PRIMARY, EXAMPLE_TEAM])).toEqual({
      declined: ROOT_UNKNOWN,
    });
  });

  it('invites each person an event adds, an attendee part of its own, never the account', () => {
    expect(
      parts(TOOL.createEvent, {
        calendarId: 'primary',
        summary: 'Sync',
        ...at,
        attendees: [
          { email: 'Bob@Acme.example' },
          { email: 'carol@customer.example' },
          { email: ACCOUNT },
        ],
      }),
    ).toEqual([
      { type: 'calendar', resource: PRIMARY, action: ACTION.eventCreate },
      {
        type: 'attendee',
        resource: `${PRIMARY}:bob@acme.example`,
        action: ACTION.invite,
        fields: { domain: 'acme.example' },
      },
      {
        type: 'attendee',
        resource: `${PRIMARY}:carol@customer.example`,
        action: ACTION.invite,
        fields: { domain: 'customer.example' },
      },
    ]);
  });

  it('lets Google email the guests of a cancellation as a part of its own, unless told not to', () => {
    expect(
      parts(TOOL.deleteEvent, { calendarId: 'primary', eventId: EVENT }).map((p) => p.action),
    ).toEqual([ACTION.eventDelete, ACTION.notifyGuests]);
    expect(
      parts(TOOL.deleteEvent, { calendarId: 'primary', eventId: EVENT, sendUpdates: 'none' }).map(
        (p) => p.action,
      ),
    ).toEqual([ACTION.eventDelete]);
  });

  it('declines the MCP-only attendeeEmails and notificationLevel, a value outside its enum or type, maxResults 251 and a tool it does not declare', async () => {
    const cases: [string, Record<string, unknown>, RegExp][] = [
      [
        TOOL.createEvent,
        { calendarId: 'primary', summary: 'x', ...at, attendeeEmails: ['x@example.com'] },
        /^attendeeEmails: not an argument/,
      ],
      [
        TOOL.updateEvent,
        { calendarId: 'primary', eventId: EVENT, notificationLevel: 'NONE' },
        /^notificationLevel: not an argument/,
      ],
      [TOOL.listCalendars, { pageSize: 10 }, /^pageSize: not an argument/],
      [
        TOOL.respondToEvent,
        { calendarId: 'primary', eventId: EVENT, responseStatus: 'maybe' },
        /expected one of accepted, declined, tentative/,
      ],
      [
        TOOL.deleteEvent,
        { calendarId: 'primary', eventId: EVENT, sendUpdates: 'NONE' },
        /expected one of all, externalOnly, none/,
      ],
      [
        TOOL.listEvents,
        { calendarId: 'primary', maxResults: '10' },
        /^maxResults: expected integer/,
      ],
      [TOOL.listEvents, { calendarId: 'primary', maxResults: 251 }, /^maxResults: at most 250/],
      [
        TOOL.createEvent,
        { calendarId: 'primary', summary: 'x', ...at, recurrence: [7] },
        /^recurrence\[0\]: expected string/,
      ],
      ['google_calendar__delete_calendar', {}, /^unknown tool 'google_calendar__delete_calendar'$/],
    ];
    for (const [tool, args, reason] of cases) {
      expect(await declinedBoth(tool, args), JSON.stringify(args)).toMatch(reason);
    }
    expect(
      partsOfGoogleCalendar(TOOL.listEvents, { calendarId: 'primary', maxResults: 250 }, resources),
    ).toHaveProperty('parts');
  });

  it('declines arguments that do not go together, and a free/busy of no one or of more than 49 people', async () => {
    const range = { timeMin: '2026-11-03T08:00:00Z', timeMax: '2026-11-03T18:00:00Z' };
    const many = Array.from({ length: 50 }, (_, i) => `p${i}@example.com`);
    const cases: [string, Record<string, unknown>, RegExp][] = [
      [
        TOOL.listEvents,
        { calendarId: 'primary', singleEvents: false, orderBy: 'startTime' },
        /startTime needs singleEvents/,
      ],
      [
        TOOL.updateEvent,
        { calendarId: 'primary', eventId: EVENT, startTime: at.startTime },
        /give both or neither/,
      ],
      [TOOL.updateEvent, { calendarId: 'primary', eventId: EVENT, allDay: true }, /^allDay/],
      [TOOL.createEvent, { calendarId: 'primary', summary: 'x', ...at, allDay: true }, /dates/],
      [
        TOOL.suggestTime,
        { attendeeEmails: ['a@example.com'], timeMin: 'today', timeMax: 'x' },
        /RFC3339/,
      ],
      [
        TOOL.suggestTime,
        { attendeeEmails: ['a@example.com'], timeMin: range.timeMax, timeMax: range.timeMin },
        /after timeMin/,
      ],
      [TOOL.suggestTime, { attendeeEmails: [], ...range }, /^attendeeEmails: 1 to 49 addresses\.$/],
      [
        TOOL.suggestTime,
        { attendeeEmails: many, ...range },
        /^attendeeEmails: 1 to 49 addresses\.$/,
      ],
    ];
    for (const [tool, args, reason] of cases) {
      expect(await declinedBoth(tool, args), JSON.stringify(args)).toMatch(reason);
    }
    expect(
      partsOfGoogleCalendar(
        TOOL.suggestTime,
        { attendeeEmails: many.slice(1), ...range },
        resources,
      ),
    ).toHaveProperty('parts');
  });
});
