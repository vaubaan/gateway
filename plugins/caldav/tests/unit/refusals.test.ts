/**
 * What the `caldav` split refuses, branch by branch : calendar selection, time
 * ranges, identifiers, event fields, the people a write states; and the zoning
 * `execute` holds a change or a deletion to. `parts` and `execute` read a call
 * with the same `readCaldavCall` (`src/call.ts`).
 */
import { describe, expect, test } from 'vitest';

import type { PartsOutcome, Resource } from '@vaubaan/plugin-sdk';

import { partsOfCaldav } from '../../src/parts.ts';
import { CALENDAR_MISSING, readZoning, zoneOf } from '../../src/call.ts';
import { parseAttendee } from '../../src/address.ts';
import { CALENDAR_TYPE, TOOL } from '../../src/identity.ts';
import { ACTION } from '../../src/parts.ts';
import { githubRepo, home, root, work } from './fixtures.ts';

/** The split, on the account's root and the resources given (SDK 6: discovery lists the root). */
const partsOf = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[],
): PartsOutcome => partsOfCaldav(tool, args, [root, ...resources]);

const denied = (outcome: PartsOutcome): string => {
  if (!('declined' in outcome)) throw new Error(`not declined: ${JSON.stringify(outcome)}`);
  return outcome.declined;
};

const RANGE = { calendar: 'work', start: '2026-10-26', end: '2026-11-02' };
const EVENT = {
  calendar: 'work',
  summary: 'Sync',
  start: '2026-10-27T09:00:00Z',
  end: '2026-10-27T10:00:00Z',
};
const ETAG = '"e12"';

describe('tools and arguments', () => {
  test('an unknown tool is denied', () => {
    expect(denied(partsOf('caldav__free_busy', {}, [work]))).toMatch(/unknown caldav tool/);
  });

  test('an argument the tool does not declare is denied', () => {
    expect(
      denied(
        partsOf(
          TOOL.getEvent,
          { calendar: 'work', event_id: 'a.ics', raw_ics: 'BEGIN:VCALENDAR' },
          [work],
        ),
      ),
    ).toMatch(/raw_ics: not an argument/);
  });
});

describe('calendar selection', () => {
  test('no calendar named: denied, never deduced, not even the only one', () => {
    const { calendar: _omitted, ...unnamed } = RANGE;
    expect(denied(partsOf(TOOL.listEvents, unnamed, [work]))).toBe(CALENDAR_MISSING);
    expect(denied(partsOf(TOOL.listEvents, unnamed, [work, home]))).toBe(CALENDAR_MISSING);
  });

  test('a named calendar must be one of the mission', () => {
    expect(partsOf(TOOL.listEvents, { ...RANGE, calendar: 'home' }, [work, home])).toEqual({
      parts: [{ type: CALENDAR_TYPE, resource: 'home', action: ACTION.readEvents }],
    });
    expect(denied(partsOf(TOOL.listEvents, { ...RANGE, calendar: 'secret' }, [work]))).toMatch(
      /'secret' is not a known calendar/,
    );
  });

  test.each(['..', '.', 'a/b', '%2e%2e', 'work\n', '', 42])(
    'a malformed calendar %j is denied',
    (calendar) => {
      expect('declined' in partsOf(TOOL.listEvents, { ...RANGE, calendar }, [work])).toBe(true);
    },
  );

  test('no calendar resource : denied, as an unknown one', () => {
    expect(
      denied(partsOf(TOOL.getEvent, { calendar: 'work', event_id: 'a.ics' }, [githubRepo])),
    ).toMatch(/'work' is not a known calendar/);
  });
});

describe('list_events — time ranges', () => {
  test('offsets are honoured : the same instant written two ways', () => {
    // 2026-10-01T02:00+02:00 is 2026-10-01T00:00Z: 31 days exactly, a plain read.
    expect(
      partsOf(
        TOOL.listEvents,
        { calendar: 'work', start: '2026-10-01T02:00:00+02:00', end: '2026-11-01T00:00:00Z' },
        [work],
      ),
    ).toEqual({ parts: [{ type: CALENDAR_TYPE, resource: 'work', action: ACTION.readEvents }] });
  });

  test.each([
    [{ start: '2026-10-01', end: '2027-10-03' }, /longer than 366 days/],
    [{ start: '2026-10-02', end: '2026-10-01' }, /after start/],
    [{ start: '2026-10-01', end: '2026-10-01' }, /after start/],
    [{ start: 'tomorrow', end: '2026-10-01' }, /start: missing or malformed/],
    [{ start: '2026-10-01' }, /end: missing or malformed/],
    [{ start: '2026-02-30', end: '2026-03-02' }, /start/],
    [{ start: '2026-10-01T10:00:00', end: '2026-10-02' }, /start/],
    [{ ...RANGE, max_results: 0 }, /max_results/],
    [{ ...RANGE, max_results: 201 }, /max_results/],
    [{ ...RANGE, max_results: 2.5 }, /max_results/],
  ])('denies %j', (args, reason) => {
    expect(denied(partsOf(TOOL.listEvents, { calendar: 'work', ...args }, [work]))).toMatch(reason);
  });
});

describe('get_event — identifiers', () => {
  test.each([
    '..',
    '.',
    '.hidden',
    'a/../b',
    '%2e%2e',
    '..%2f',
    'a b',
    'r1?x=1#y',
    'x\ny',
    '',
    'a'.repeat(256),
  ])('a malformed event id %j is denied', (event_id) => {
    expect('declined' in partsOf(TOOL.getEvent, { calendar: 'work', event_id }, [work])).toBe(true);
  });
});

describe('create_event — fields and attendees', () => {
  test('inviting the account itself notifies nobody', () => {
    expect(
      partsOf(TOOL.createEvent, { ...EVENT, attendees: ['Ada <ada@example.com>'] }, [work]),
    ).toEqual(partsOf(TOOL.createEvent, EVENT, [work]));
  });

  test.each([
    [{ ...EVENT, attendees: ['a@example.com, b@evil.example'] }, /not exactly one e-mail address/],
    [{ ...EVENT, attendees: 'bob@example.com' }, /list of addresses/],
    [
      { ...EVENT, attendees: Array.from({ length: 101 }, (_, i) => `p${i}@example.com`) },
      /at most 100/,
    ],
    [{ ...EVENT, summary: undefined }, /summary: missing/],
    [{ ...EVENT, summary: '   ' }, /summary: must not be empty/],
    [{ ...EVENT, summary: 'a\u0007b' }, /control character/],
    [{ ...EVENT, summary: 'x'.repeat(501) }, /at most 500/],
    [{ ...EVENT, description: 'x'.repeat(8001) }, /at most 8000/],
    [{ ...EVENT, end: undefined }, /give both/],
    [{ ...EVENT, end: '2026-10-27T08:00:00Z' }, /after start/],
    [{ ...EVENT, start: '2026-10-27T09:00:00' }, /instant with its offset/],
    [{ ...EVENT, timezone: 'Mars/Olympus' }, /IANA/],
    [{ ...EVENT, timezone: '../etc' }, /IANA/],
    [{ ...EVENT, timezone: 'Europe/Paris' }, /wall-clock/],
    [{ ...EVENT, all_day: true }, /all-day event takes a date/],
    [{ ...EVENT, all_day: 'yes' }, /all_day/],
    [
      {
        calendar: 'work',
        summary: 's',
        start: '2026-12-24',
        end: '2026-12-25',
        all_day: true,
        timezone: 'UTC',
      },
      /an all-day event has none/,
    ],
  ])('denies %j', (args, reason) => {
    expect(denied(partsOf(TOOL.createEvent, args, [work]))).toMatch(reason);
  });

  test('a wall-clock time with a timezone, and an all-day event, are accepted', () => {
    expect(
      'parts' in
        partsOf(
          TOOL.createEvent,
          {
            calendar: 'work',
            summary: 's',
            start: '2026-10-27T10:00',
            end: '2026-10-27T11:00',
            timezone: 'Europe/Paris',
          },
          [work],
        ),
    ).toBe(true);
    expect(
      'parts' in
        partsOf(
          TOOL.createEvent,
          { calendar: 'work', summary: 's', start: '2026-12-24', end: '2026-12-25', all_day: true },
          [work],
        ),
    ).toBe(true);
  });
});

describe('update_event and delete_event — what the call states', () => {
  const target = { event_id: 'evt-1.ics', etag: ETAG };

  test.each([
    [TOOL.updateEvent, { calendar: 'work', event_id: 'evt-1.ics', summary: 'x' }, /etag: missing/],
    [TOOL.updateEvent, { calendar: 'work', ...target, etag: 'a b' }, /etag: malformed/],
    [
      TOOL.updateEvent,
      { calendar: 'work', ...target, etag: '"x"\r\nX-Evil: 1' },
      /etag: malformed/,
    ],
    [TOOL.updateEvent, { calendar: 'work', ...target }, /nothing to change/],
    [TOOL.updateEvent, { calendar: 'work', ...target, start: '2026-10-27T09:00:00Z' }, /give both/],
    [
      TOOL.updateEvent,
      { calendar: 'work', ...target, timezone: 'Europe/Paris' },
      /with start and end only/,
    ],
    [TOOL.updateEvent, { calendar: 'work', ...target, summary: '' }, /must not be empty/],
    [
      TOOL.updateEvent,
      { calendar: 'work', ...target, summary: 'x', removed_attendees: ['not an address'] },
      /removed_attendees/,
    ],
    [TOOL.deleteEvent, { calendar: 'work', etag: ETAG }, /event_id: missing/],
    [
      TOOL.deleteEvent,
      { calendar: 'work', ...target, attendees: [42] },
      /not exactly one e-mail address/,
    ],
    [TOOL.deleteEvent, { calendar: 'work', ...target, summary: 'x' }, /summary: not an argument/],
  ])('%s denies %j', (tool, args, reason) => {
    expect(denied(partsOf(tool, args, [work]))).toMatch(reason);
  });

  test('an empty location or description removes it', () => {
    expect(
      'parts' in
        partsOf(TOOL.updateEvent, { calendar: 'work', ...target, location: '', description: '' }, [
          work,
        ]),
    ).toBe(true);
  });
});

describe('zoning', () => {
  test('lists are read case-insensitively ; the account addresses may be a list or a string', () => {
    const z = readZoning({
      ...work,
      metadata: {
        internal_domains: ['Example.COM'],
        account_addresses: ['Ada@Example.com'],
        allowlist_domains: 'x',
      },
    });
    expect(z).toEqual({
      internal_domains: ['example.com'],
      allowlist_domains: ['x'],
      allowlist_addresses: [],
      account_addresses: ['ada@example.com'],
    });
    expect(zoneOf([parseAttendee('ada@example.com'), parseAttendee('b@example.com')], z)).toBe(
      'internal',
    );
    expect(zoneOf([null], z)).toBe('external');
    expect(zoneOf([], z)).toBe('none');
  });
});
