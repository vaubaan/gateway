/**
 * The refusals of the split, `parts()` (ported from the 5.x classifier suite, same inputs, same
 * sentences): what does not read is declined before anything is judged, naming nothing the
 * mission does not hold.
 */
import { describe, expect, test } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import { TOOL } from '../../src/identity.ts';
import { CALENDAR_MISSING, googleCalendarPlugin } from '../../src/index.ts';
import { EVENT, PRIMARY, primary, root, team } from './fixtures.ts';

const at = { startTime: '2026-11-03T10:00:00Z', endTime: '2026-11-03T11:00:00Z' };
const range = { timeMin: '2026-11-03T08:00:00Z', timeMax: '2026-11-03T18:00:00Z' };

function denied(tool: string, args: Record<string, unknown>, resources = [root, primary, team]) {
  const out = googleCalendarPlugin.parts(tool, args, resources);
  if (!('declined' in out)) throw new Error('expected a refusal');
  return out.declined;
}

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
    // No root: the call is declined on the missing root, even with the primary calendar there.
    expect(denied(TOOL.searchEvents, { calendarId: 'primary', q: 'x' }, [primary, team])).toBe(
      ROOT_UNKNOWN,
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
