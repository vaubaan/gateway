/**
 * The classifier of `google-calendar`, branch by branch: the calendar of the
 * mission, the event id, the zones of the people invited (inside or outside
 * the company, by the calendar's `internal_domains`), the guests Google
 * emails on a change or a deletion, and every refusal.
 */
import { describe, expect, test } from 'vitest';

import { serializeSlice } from '@vaubaan/plugin-sdk';

import { classifyGoogleCalendar } from '../../src/classify.ts';
import { TOOL } from '../../src/identity.ts';
import { CALENDAR_MISSING } from '../../src/index.ts';
import { EVENT, PRIMARY, PRIMARY_ID, TEAM, primary, root, team } from './fixtures.ts';

const at = { startTime: '2026-11-03T10:00:00Z', endTime: '2026-11-03T11:00:00Z' };
const range = { timeMin: '2026-11-03T08:00:00Z', timeMax: '2026-11-03T18:00:00Z' };

function slices(tool: string, args: Record<string, unknown>, resources = [root, primary, team]) {
  const out = classifyGoogleCalendar(tool, args, resources);
  if ('denied' in out) throw new Error(`denied: ${out.denied}`);
  return out.slices.map(serializeSlice);
}

function denied(tool: string, args: Record<string, unknown>, resources = [root, primary, team]) {
  const out = classifyGoogleCalendar(tool, args, resources);
  if (!('denied' in out)) throw new Error('expected a refusal');
  return out.denied;
}

describe('reads', () => {
  test('list_calendars is one root leaf, naming no calendar (answered from the mission)', () => {
    expect(slices(TOOL.listCalendars, {})).toEqual(['google-calendar.calendars-list.R']);
  });

  test('list_events on a named calendar, by ref or by id; "primary" from the root', () => {
    expect(slices(TOOL.listEvents, { calendarId: TEAM })).toEqual([
      `google-calendar.calendar[${TEAM}].event[*].R`,
    ]);
    expect(slices(TOOL.listEvents, { calendarId: PRIMARY_ID })).toEqual([
      `google-calendar.calendar[${PRIMARY}].event[*].R`,
    ]);
    expect(slices(TOOL.listEvents, { calendarId: 'primary' })).toEqual([
      `google-calendar.calendar[${PRIMARY}].event[*].R`,
    ]);
    expect(slices(TOOL.listEvents, { calendarId: 'primary' })).toEqual([
      `google-calendar.calendar[${PRIMARY}].event[*].R`,
    ]);
  });

  test('get_event names the event; search_events the calendar named, "primary" from the root', () => {
    expect(slices(TOOL.getEvent, { calendarId: 'primary', eventId: EVENT })).toEqual([
      `google-calendar.calendar[${PRIMARY}].event[${EVENT}].R`,
    ]);
    expect(slices(TOOL.searchEvents, { calendarId: 'primary', q: 'review' })).toEqual([
      `google-calendar.calendar[${PRIMARY}].event[*].R`,
    ]);
    expect(slices(TOOL.searchEvents, { q: 'review', calendarId: TEAM })).toEqual([
      `google-calendar.calendar[${TEAM}].event[*].R`,
    ]);
  });

  test('suggest_time reads free/busy, whoever is asked about', () => {
    expect(
      slices(TOOL.suggestTime, { attendeeEmails: ['zoe@elsewhere.example'], ...range }),
    ).toEqual(['google-calendar.free-busy.R']);
  });
});

describe('writes and who they reach', () => {
  test('an event without guests is a creation only', () => {
    expect(slices(TOOL.createEvent, { calendarId: 'primary', summary: 'Focus', ...at })).toEqual([
      `google-calendar.calendar[${PRIMARY}].event.W`,
    ]);
  });

  test('inviting oneself reaches nobody; colleagues and rooms are internal; anyone else external', () => {
    expect(
      slices(TOOL.createEvent, {
        calendarId: 'primary',
        summary: 'x',
        ...at,
        attendees: [{ email: PRIMARY_ID }],
      }),
    ).toEqual([`google-calendar.calendar[${PRIMARY}].event.W`]);
    expect(
      slices(TOOL.createEvent, {
        calendarId: 'primary',
        summary: 'x',
        ...at,
        attendees: [
          { email: 'Bob@ACME.example' },
          { email: 'c_1888abc@resource.calendar.google.com', optional: true },
        ],
      }),
    ).toEqual([
      `google-calendar.calendar[${PRIMARY}].event.W`,
      `google-calendar.calendar[${PRIMARY}].guests[internal].W`,
    ]);
    expect(
      slices(TOOL.createEvent, {
        calendarId: 'primary',
        summary: 'x',
        ...at,
        attendees: [{ email: 'bob@acme.example' }, { email: 'carol@customer.example' }],
      }),
    ).toEqual([
      `google-calendar.calendar[${PRIMARY}].event.W`,
      `google-calendar.calendar[${PRIMARY}].guests[external].W`,
      `google-calendar.calendar[${PRIMARY}].guests[internal].W`,
    ]);
  });

  test('a calendar without internal domains takes every other person as external', () => {
    const bare = { ...primary, metadata: { primary: true, account_email: PRIMARY_ID } };
    expect(
      slices(
        TOOL.createEvent,
        { calendarId: 'primary', summary: 'x', ...at, attendees: [{ email: 'bob@acme.example' }] },
        [root, bare],
      ),
    ).toContain(`google-calendar.calendar[${PRIMARY}].guests[external].W`);
  });

  test('a change lets Google email the guests unless sendUpdates is none', () => {
    expect(
      slices(TOOL.updateEvent, { calendarId: 'primary', eventId: EVENT, summary: 'Moved' }),
    ).toEqual([
      `google-calendar.calendar[${PRIMARY}].event[${EVENT}].W`,
      `google-calendar.calendar[${PRIMARY}].event[${EVENT}].notify.W`,
    ]);
    expect(
      slices(TOOL.updateEvent, {
        calendarId: 'primary',
        eventId: EVENT,
        sendUpdates: 'none',
        addedAttendees: [{ email: 'dan@vendor.example' }],
      }),
    ).toEqual([
      `google-calendar.calendar[${PRIMARY}].event[${EVENT}].W`,
      `google-calendar.calendar[${PRIMARY}].guests[external].W`,
    ]);
    expect(
      slices(TOOL.updateEvent, {
        calendarId: 'primary',
        eventId: EVENT,
        sendUpdates: 'externalOnly',
      }),
    ).toContain(`google-calendar.calendar[${PRIMARY}].event[${EVENT}].notify.W`);
  });

  test('a deletion and an answer have their own verbs', () => {
    expect(slices(TOOL.deleteEvent, { eventId: EVENT, calendarId: TEAM })).toEqual([
      `google-calendar.calendar[${TEAM}].event[${EVENT}].delete.W`,
      `google-calendar.calendar[${TEAM}].event[${EVENT}].notify.W`,
    ]);
    expect(
      slices(TOOL.respondToEvent, {
        calendarId: 'primary',
        eventId: EVENT,
        responseStatus: 'declined',
      }),
    ).toEqual([`google-calendar.calendar[${PRIMARY}].event[${EVENT}].response.W`]);
  });
});

describe('refusals', () => {
  test('no calendar, one outside the resources, malformed, or a primary they lack: naming nothing', () => {
    expect(denied(TOOL.listEvents, {})).toBe(CALENDAR_MISSING);
    expect(denied(TOOL.listEvents, {}, [root, primary])).toBe(CALENDAR_MISSING);
    expect(denied(TOOL.listEvents, { calendarId: 'bob@acme.example' })).toMatch(
      /'bob@acme.example' is not a known calendar/,
    );
    expect(
      denied(TOOL.listEvents, { calendarId: 'en.french#holiday@group.v.calendar.google.com' }),
    ).toMatch(/expected a calendar ref/);
    // The primary calendar not among the resources: refused, never saying which it is.
    const refusal = denied(TOOL.listEvents, { calendarId: 'primary' }, [root, team]);
    expect(refusal).toMatch(/'primary' is not a known calendar/);
    expect(refusal).not.toContain(PRIMARY);
    // No root: 'primary' names nothing, even with the primary calendar there.
    expect(denied(TOOL.searchEvents, { calendarId: 'primary', q: 'x' }, [primary, team])).toMatch(
      /'primary' is not a known calendar/,
    );
  });

  test('an event id outside its grammar', () => {
    expect(denied(TOOL.getEvent, { calendarId: 'primary', eventId: '../x' })).toMatch(
      /expected a Google event id/,
    );
    expect(denied(TOOL.getEvent, { calendarId: 'primary' })).toMatch(/eventId: required/);
  });

  test('an attendee that is not exactly one address, or carries other fields', () => {
    for (const email of ['bob', 'a@b.example, c@d.example', 'Bob <bob@acme.example>', 7]) {
      expect(
        denied(TOOL.createEvent, {
          calendarId: 'primary',
          summary: 'x',
          ...at,
          attendees: [{ email }],
        }),
      ).toMatch(/attendees\[0\]\.email: expected exactly one email address/);
    }
    expect(
      denied(TOOL.createEvent, {
        calendarId: 'primary',
        summary: 'x',
        ...at,
        attendees: [{ email: 'bob@acme.example', responseStatus: 'accepted' }],
      }),
    ).toMatch(/responseStatus not accepted/);
    expect(
      denied(TOOL.createEvent, {
        calendarId: 'primary',
        summary: 'x',
        ...at,
        attendees: 'bob@acme.example',
      }),
    ).toMatch(/expected a list of attendees/);
  });

  test('undeclared, MCP-only and ill-typed arguments; an unknown tool', () => {
    expect(
      denied(TOOL.createEvent, {
        calendarId: 'primary',
        summary: 'x',
        ...at,
        attendeeEmails: ['x@y.example'],
      }),
    ).toMatch(/attendeeEmails/);
    expect(
      denied(TOOL.updateEvent, {
        calendarId: 'primary',
        eventId: EVENT,
        notificationLevel: 'NONE',
      }),
    ).toMatch(/notificationLevel/);
    expect(denied(TOOL.listCalendars, { pageSize: 10 })).toMatch(/pageSize/);
    expect(
      denied(TOOL.respondToEvent, {
        calendarId: 'primary',
        eventId: EVENT,
        responseStatus: 'maybe',
      }),
    ).toMatch(/expected one of accepted, declined, tentative/);
    expect(
      denied(TOOL.deleteEvent, { calendarId: 'primary', eventId: EVENT, sendUpdates: 'NONE' }),
    ).toMatch(/expected one of all, externalOnly, none/);
    expect(denied(TOOL.listEvents, { calendarId: 'primary', maxResults: '10' })).toMatch(
      /maxResults: expected integer/,
    );
    expect(denied(TOOL.listEvents, { calendarId: 'primary', maxResults: 251 })).toMatch(
      /maxResults: at most 250/,
    );
    expect(
      denied(TOOL.createEvent, { calendarId: 'primary', summary: 'x', ...at, recurrence: [7] }),
    ).toMatch(/recurrence\[0\]: expected string/);
    expect(denied('google_calendar__delete_calendar', {})).toMatch(/unknown tool/);
  });

  test('arguments that go together', () => {
    expect(
      denied(TOOL.listEvents, { calendarId: 'primary', singleEvents: false, orderBy: 'startTime' }),
    ).toMatch(/startTime needs singleEvents/);
    expect(
      denied(TOOL.updateEvent, { calendarId: 'primary', eventId: EVENT, startTime: at.startTime }),
    ).toMatch(/give both or neither/);
    expect(
      denied(TOOL.updateEvent, { calendarId: 'primary', eventId: EVENT, allDay: true }),
    ).toMatch(/allDay/);
    expect(
      denied(TOOL.createEvent, { calendarId: 'primary', summary: 'x', ...at, allDay: true }),
    ).toMatch(/dates/);
    expect(
      denied(TOOL.suggestTime, { attendeeEmails: ['a@b.example'], timeMin: 'today', timeMax: 'x' }),
    ).toMatch(/RFC3339/);
    expect(
      denied(TOOL.suggestTime, {
        attendeeEmails: ['a@b.example'],
        timeMin: range.timeMax,
        timeMax: range.timeMin,
      }),
    ).toMatch(/after timeMin/);
    expect(denied(TOOL.suggestTime, { attendeeEmails: [], ...range })).toMatch(/1 to 49/);
  });
});
