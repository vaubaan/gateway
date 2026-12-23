/**
 * Mandatory suite of the `google-calendar` plugin: the SDK kit (definition,
 * identifier proof), the facts of its actions, the identity, the credential, the tool surface declared
 * in code. No network.
 */
import { describe, expect, test } from 'vitest';

import { toolPrefixFor } from '@vaubaan/plugin-sdk';
import { assertIdentifiersRefused } from '@vaubaan/plugin-sdk/testing';

import { SERVICE_ID, SCOPES, TOOL } from '../../src/identity.ts';
import { googleCalendarPlugin } from '../../src/index.ts';
import { EVENT_GET, SAMPLES, context, primary, team } from './fixtures.ts';

describe('google-calendar plugin — structural kit', () => {
  test('hostile identifiers are refused by the split and by execute, or never reach a URL', async () => {
    const report = await assertIdentifiersRefused(googleCalendarPlugin, SAMPLES, {
      resources: [primary, team],
      context: (fetch, resources) => context(fetch, resources),
      routes: [EVENT_GET],
    });
    expect(report.toolsChecked).toBe(googleCalendarPlugin.tools.length);
    // Found by running the samples: the arguments that are a segment of a request path.
    expect([...new Set(report.pathIdentifiers.map((p) => p.argument))].sort()).toEqual([
      'calendarId',
      'eventId',
    ]);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedBySplit);
  });

  test('the tools are the TOOL table, in order', () => {
    const prefix = toolPrefixFor(SERVICE_ID);
    expect(prefix).toBe('google_calendar__');
    expect(googleCalendarPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(googleCalendarPlugin.tools).toHaveLength(9);
  });

  test('the facts : creating is repairable, changing and deleting at a price, inviting and emailing the guests cannot be undone ; no catch-all', () => {
    const facts = (id: string) =>
      googleCalendarPlugin.actions.find((a) => a.id === `${SERVICE_ID}.${id}`)?.facts;
    expect(facts('event-create')?.reversibility).toBe('reversible');
    expect(facts('event-change')?.reversibility).toBe('costly');
    expect(facts('event-delete')?.reversibility).toBe('costly');
    expect(facts('invite')?.reversibility).toBe('irreversible');
    expect(facts('notify-guests')?.reversibility).toBe('irreversible');
    expect(googleCalendarPlugin.actions.map((a) => a.id)).not.toContain(
      `${SERVICE_ID}.uncategorized-write`,
    );
  });
});

describe('google-calendar credential — a client of the OAuth broker', () => {
  test('brokered at "google", the two narrow scopes, never the full calendar scope', () => {
    expect(googleCalendarPlugin.credential).toMatchObject({
      kind: 'oauth2',
      broker: { provider: 'google' },
      scopes: [SCOPES.calendarListRead, SCOPES.events],
    });
    const spec = googleCalendarPlugin.credential;
    if (spec.kind !== 'oauth2') throw new Error('expected oauth2');
    expect(spec.scopes).not.toContain('https://www.googleapis.com/auth/calendar');
  });
});

describe('google-calendar tools — declared in code', () => {
  const props = (name: string) =>
    Object.keys(
      googleCalendarPlugin.tools.find((t) => t.name === name)?.inputSchema.properties ?? {},
    );

  test('every tool but list_calendars and suggest_time names its calendar', () => {
    for (const tool of googleCalendarPlugin.tools) {
      const locates = !([TOOL.listCalendars, TOOL.suggestTime] as string[]).includes(tool.name);
      expect(props(tool.name).includes('calendarId'), tool.name).toBe(locates);
    }
    expect(props(TOOL.listCalendars)).toEqual([]);
  });

  test('the MCP-only and deprecated arguments are gone; sendUpdates replaces notificationLevel', () => {
    const all = googleCalendarPlugin.tools.flatMap((t) => props(t.name));
    for (const gone of [
      'notificationLevel',
      'eventTypeFilter',
      'addedAttendeeEmails',
      'pageSize',
      'fullText',
      'query',
    ]) {
      expect(all, gone).not.toContain(gone);
    }
    expect(props(TOOL.createEvent)).not.toContain('attendeeEmails');
    for (const tool of [
      TOOL.createEvent,
      TOOL.updateEvent,
      TOOL.deleteEvent,
      TOOL.respondToEvent,
    ]) {
      expect(props(tool)).toContain('sendUpdates');
    }
  });

  test('every required argument is declared', () => {
    for (const tool of googleCalendarPlugin.tools) {
      for (const name of tool.inputSchema.required ?? []) expect(props(tool.name)).toContain(name);
    }
  });
});
