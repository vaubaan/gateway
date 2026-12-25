/**
 * The `caldav` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account as the root, its calendars under it; the porting table; the use cases replayed
 * on the demo data under the default limits. A wrong split is a security hole (risk model §7):
 * the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import {
  assertPartsCoverage,
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertUseCases,
} from '@vaubaan/plugin-sdk/testing';

import caldavDemo from '../../src/demo.ts';
import caldavPlugin, {
  ACTION,
  EXAMPLE_HOME,
  EXAMPLE_HOME_CALENDAR,
  EXAMPLE_WORK_CALENDAR,
  partsOfCaldav,
  TOOL,
} from '../../src/index.ts';
import { plainServer } from './fake-caldav.ts';
import { execCtx } from './fixtures.ts';

const resources = [EXAMPLE_HOME, EXAMPLE_WORK_CALENDAR, EXAMPLE_HOME_CALENDAR];
const EVENT = { summary: 'Sync', start: '2026-10-27T09:00:00Z', end: '2026-10-27T10:00:00Z' };
const actionsOf = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfCaldav(tool, { calendar: 'work', ...args }, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts.map((p) => p.action);
};

describe('caldav in SDK 6', () => {
  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(caldavPlugin, caldavDemo);
  });

  it("sends the account's own address to self by a default rule, no built-in correspondent", () => {
    expect(caldavPlugin.resourceTypes?.find((t) => t.id === 'attendee')?.defaultRules).toEqual([
      {
        label: 'self',
        operator: 'and',
        when: [{ field: 'name', from: { metadata: 'account_addresses' } }],
      },
    ]);
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(caldavPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(caldavPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(caldavPlugin)).not.toThrow();
  });

  it('replays its use cases on its demo data, every action reached, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(caldavPlugin, caldavDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('lists the calendars with a read on each calendar of the mission', () => {
    expect(partsOfCaldav(TOOL.listCalendars, {}, resources)).toEqual({
      parts: [
        { type: 'calendar', resource: 'work', action: ACTION.readCalendars },
        { type: 'calendar', resource: 'home', action: ACTION.readCalendars },
      ],
    });
  });

  it('adds the wide range past 31 days, and one attendee part per person a write concerns', () => {
    expect(
      actionsOf(TOOL.listEvents, { calendar: 'work', start: '2026-10-01', end: '2026-12-01' }),
    ).toEqual([ACTION.readEvents, ACTION.readWideRange]);
    expect(actionsOf(TOOL.createEvent, EVENT)).toEqual([ACTION.eventCreate]);
    const outcome = partsOfCaldav(
      TOOL.createEvent,
      {
        calendar: 'work',
        ...EVENT,
        attendees: ['Bob@Example.com', 'eve@evil.example', 'ada@example.com'],
      },
      resources,
    );
    expect(outcome).toEqual({
      parts: [
        { type: 'calendar', resource: 'work', action: ACTION.eventCreate },
        {
          type: 'attendee',
          resource: 'work:bob@example.com',
          action: ACTION.notifyAttendee,
          fields: { domain: 'example.com' },
        },
        {
          type: 'attendee',
          resource: 'work:eve@evil.example',
          action: ACTION.notifyAttendee,
          fields: { domain: 'evil.example' },
        },
      ],
    });
    expect(
      actionsOf(TOOL.deleteEvent, {
        calendar: 'work',
        event_id: 'e.ics',
        etag: '"1"',
        attendees: ['carol@partner.org'],
      }),
    ).toEqual([ACTION.eventDelete, ACTION.notifyAttendee]);
  });

  it("declines every call when the account's root is missing", () => {
    const withoutRoot = [EXAMPLE_WORK_CALENDAR, EXAMPLE_HOME_CALENDAR];
    expect(partsOfCaldav(TOOL.listCalendars, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });

  it.each([
    [{ attendees: ['a@example.com, b@evil.example'] }, /not exactly one e-mail address/],
    [{ attendees: 'bob@example.com' }, /list of addresses/],
    [{ attendees: Array.from({ length: 101 }, (_, i) => `p${i}@example.com`) }, /at most 100/],
    [{ summary: undefined }, /summary: missing/],
    [{ summary: '   ' }, /summary: must not be empty/],
    [{ summary: 'a\u0007b' }, /control character/],
    [{ summary: 'x'.repeat(501) }, /at most 500/],
    [{ description: 'x'.repeat(8001) }, /at most 8000/],
    [{ end: undefined }, /give both/],
    [{ end: '2026-10-27T08:00:00Z' }, /after start/],
    [{ start: '2026-10-27T09:00:00' }, /instant with its offset/],
    [{ timezone: 'Mars/Olympus' }, /IANA/],
    [{ timezone: '../etc' }, /IANA/],
    [{ timezone: 'Europe/Paris' }, /wall-clock/],
    [{ all_day: true }, /all-day event takes a date/],
    [{ all_day: 'yes' }, /all_day/],
    [
      { start: '2026-12-24', end: '2026-12-25', all_day: true, timezone: 'UTC' },
      /an all-day event has none/,
    ],
  ])(
    'declines a create_event whose fields are %j, and execute sends nothing',
    async (change, reason) => {
      const args = { calendar: 'work', ...EVENT, ...change };
      const outcome = partsOfCaldav(TOOL.createEvent, args, resources);
      expect(outcome).toHaveProperty('declined');
      expect('declined' in outcome && outcome.declined).toMatch(reason);
      const server = plainServer();
      const result = await caldavPlugin.execute(execCtx(server, resources), TOOL.createEvent, args);
      expect(server.requests).toEqual([]);
      expect(result.isError).toBe(true);
      expect((result.content[0] as { text: string }).text).toBe(
        `caldav: ${'declined' in outcome ? outcome.declined : ''}`,
      );
    },
  );

  it('splits a create_event of 100 attendees, the bound itself', () => {
    const attendees = Array.from({ length: 100 }, (_, i) => `p${i}@example.com`);
    expect(
      partsOfCaldav(TOOL.createEvent, { calendar: 'work', ...EVENT, attendees }, resources),
    ).toHaveProperty('parts');
  });
});
