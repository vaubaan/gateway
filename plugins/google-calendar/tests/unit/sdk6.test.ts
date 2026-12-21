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
  assertPortingTable,
  assertUseCases,
  assertZoneLabels,
  demoResources,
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

const PLUGIN_DIR = new URL('../../', import.meta.url);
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

  it('keeps its porting table: the fallback and the guest zones fall', () => {
    const table = assertPortingTable(PLUGIN_DIR, googleCalendarPlugin);
    expect(table.formerIds).toEqual({
      'google-calendar.uncategorized-write': 'tombe',
      'google-calendar.invite-internal': 'tombe',
      'google-calendar.invite-external': 'tombe',
    });
  });

  it("turns each calendar's internal domains into the attendee label Internal", () => {
    const zones = assertZoneLabels(PLUGIN_DIR, googleCalendarPlugin);
    expect(zones.labels.map((z) => [z.type, z.label, z.key, z.action])).toEqual([
      ['attendee', 'internal', 'internal_domains', ACTION.invite],
    ]);
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(googleCalendarPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(googleCalendarPlugin)).not.toThrow();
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
});
