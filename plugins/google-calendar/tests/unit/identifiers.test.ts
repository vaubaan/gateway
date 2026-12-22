/**
 * The identifier grammars of `google-calendar`, and the proof that a hostile
 * identifier is refused by the split (`parts()`) and by `execute` alike, before any
 * request (ADR plugin-identifiers-one-grammar-for-classify-and-execute).
 */
import { describe, expect, test } from 'vitest';

import { mockFetch, refusalText, type MockFetch } from '@vaubaan/plugin-sdk/testing';

import { executeGoogleCalendar } from '../../src/execute.ts';
import {
  calendarIdOf,
  calendarRefFromArgument,
  calendarRefOf,
  eventId,
  parseAddress,
  pathSegment,
} from '../../src/identifiers.ts';
import { CALENDAR_TYPE, TOOL } from '../../src/identity.ts';
import { googleCalendarPlugin } from '../../src/index.ts';
import { ACTION } from '../../src/parts.ts';
import {
  EVENT,
  EVENT_GET,
  PRIMARY_ID,
  context,
  primary,
  requestOf,
  root,
  team,
} from './fixtures.ts';

const HOSTILE = ['..', '../x', '%2e%2e', 'a/..', '%2fetc', 'a b', '*', ''];

describe('grammars', () => {
  test('a calendar id and its ref are one to one', () => {
    expect(calendarRefOf('alice@acme.example')).toBe('alice~acme.example');
    expect(calendarIdOf('alice~acme.example')).toBe('alice@acme.example');
    expect(calendarRefFromArgument('c_1@group.calendar.google.com')).toBe(
      'c_1~group.calendar.google.com',
    );
    for (const bad of [
      'en.french#holiday@group.v.calendar.google.com',
      'a+b@x.example',
      'a~b@x.example',
      'nobody',
    ]) {
      expect(calendarRefOf(bad), bad).toBeNull();
    }
  });

  test('an event id is letters, digits, _ and -', () => {
    expect(eventId('7kd8h3j2l1_20261103T100000Z')).toBe('7kd8h3j2l1_20261103T100000Z');
    for (const bad of HOSTILE) expect(eventId(bad), bad).toBeNull();
  });

  test('a path segment is percent-encoded, never repaired: separators and dot segments are refused', () => {
    expect(pathSegment('alice@acme.example')).toBe('alice%40acme.example');
    expect(pathSegment('7kd8h3j2l1_20261103T100000Z')).toBe('7kd8h3j2l1_20261103T100000Z');
    for (const bad of ['', '.', '..', 'a/b', 'a?b', 'a#b', '%2e%2e', 'a\\b', 'a\nb']) {
      expect(pathSegment(bad), bad).toBeNull();
    }
  });

  test('an address is exactly one address', () => {
    expect(parseAddress(' Bob@Acme.Example ')).toEqual({
      address: 'bob@acme.example',
      domain: 'acme.example',
    });
    for (const bad of [
      'bob',
      'a@b',
      'a@@b.example',
      'a@b.example,c@d.example',
      'a..b@c.example',
      'a@-b.example',
    ]) {
      expect(parseAddress(bad), bad).toBeNull();
    }
  });
});

describe('hostile identifiers are refused by the split and by execute', () => {
  // The account's root comes first, as discovery lists it: without it every call is
  // declined ROOT_UNKNOWN and the proof would say nothing about the grammar. Execute runs on
  // the same resources.
  const resources = [root, primary, team];
  const EVENT_REFUSED = 'eventId: expected a Google event id.';
  const CALENDAR_REFUSED =
    "calendarId: expected a calendar ref (alice~acme.com), a calendar id (alice@acme.com) or 'primary'. google_calendar__list_calendars lists the ones you can name.";
  const run = (fetch: MockFetch, tool: string, args: Record<string, unknown>) =>
    executeGoogleCalendar(context(fetch, resources), tool, args);

  test('a valid event id on the primary calendar is one part, the root being there', () => {
    expect(
      googleCalendarPlugin.parts(
        TOOL.getEvent,
        { calendarId: PRIMARY_ID, eventId: EVENT },
        resources,
      ),
    ).toEqual({
      parts: [{ type: CALENDAR_TYPE, resource: primary.ref, action: ACTION.eventRead }],
    });
  });

  test('a valid event id reaches the API with the same resources, the id as its path segment', async () => {
    const fetch = mockFetch([EVENT_GET]);
    const result = await run(fetch, TOOL.getEvent, { calendarId: PRIMARY_ID, eventId: EVENT });
    expect(result.isError).toBeUndefined();
    expect(fetch.calls).toHaveLength(1);
    expect(requestOf(fetch.calls[0]!)).toMatchObject({
      method: 'GET',
      path: `/calendars/alice%40acme.example/events/${EVENT}`,
    });
  });

  test.each(HOSTILE)('eventId %j', async (value) => {
    const args = { calendarId: PRIMARY_ID, eventId: value };
    expect(googleCalendarPlugin.parts(TOOL.getEvent, args, resources)).toEqual({
      declined: EVENT_REFUSED,
    });
    const fetch = mockFetch([]);
    expect(await refusalText(run(fetch, TOOL.getEvent, args))).toBe(EVENT_REFUSED);
    expect(fetch.calls).toHaveLength(0);
  });

  test.each(HOSTILE)('calendarId %j', async (value) => {
    const args = { calendarId: value };
    expect(googleCalendarPlugin.parts(TOOL.listEvents, args, resources)).toEqual({
      declined: CALENDAR_REFUSED,
    });
    const fetch = mockFetch([]);
    expect(await refusalText(run(fetch, TOOL.listEvents, args))).toBe(CALENDAR_REFUSED);
    expect(fetch.calls).toHaveLength(0);
  });
});
