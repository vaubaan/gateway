/**
 * Identifiers of the `caldav` plugin — what is executed is what was
 * split (ADR plugin-identifiers-one-grammar-for-classify-and-execute).
 *
 * The SDK kit runs every string argument of every sample through the split
 * (`parts()`) and `execute` with hostile values ; the table below holds each
 * identifier position by hand, both sides : a value the split declines is
 * declined by the executor with nothing sent.
 */
import { describe, expect, test } from 'vitest';

import type { PartsOutcome, Resource } from '@vaubaan/plugin-sdk';
import { assertIdentifiersRefused, refusalText } from '@vaubaan/plugin-sdk/testing';

import { EXAMPLE_HOME, EXAMPLE_WORK_CALENDAR } from '../../src/examples.ts';
import { caldavPlugin } from '../../src/index.ts';
import { CALENDAR_TYPE, TOOL } from '../../src/identity.ts';
import { ACTION } from '../../src/parts.ts';
import { plainServer, type FakeCaldavServer } from './fake-caldav.ts';
import { execCtx, secret } from './fixtures.ts';
import { SAMPLES } from './samples.ts';

const HOSTILE = [
  '..',
  '.',
  'a/../b',
  '../work',
  '%2e%2e',
  '..%2f',
  '%2f',
  'x\r\ny',
  'r1?x=1#y',
  '',
];

/** The plugin's split, `parts()`: what the host decides the call on. */
function partsOf(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[],
): PartsOutcome {
  // `caldavPlugin` is typed `ServicePlugin`, where `parts` is optional.
  if (caldavPlugin.parts === undefined) throw new Error('the caldav plugin has no parts()');
  return caldavPlugin.parts(tool, args, resources);
}

describe('identifier positions — hostile values, the split and execute agree', () => {
  // The account's root comes first, as discovery lists it: without it every call is
  // declined ROOT_UNKNOWN and the proof would say nothing about the grammar.
  const resources = [EXAMPLE_HOME, EXAMPLE_WORK_CALENDAR];
  const EVENT_MALFORMED = 'event_id: malformed (the event_id list_events or get_event returned).';
  const CALENDAR_MALFORMED =
    'calendar: malformed; name one with calendar. caldav__list_calendars lists the ones you can name.';
  /** The grammar's refusal of an event id: an empty one is a missing one. */
  const eventRefusal = (value: string) => (value === '' ? 'event_id: missing.' : EVENT_MALFORMED);
  /** Execute's refusals: one text for an empty and a malformed event id, the plugin's prefix. */
  const EVENT_REFUSED_BY_EXECUTE = 'caldav: event_id: missing or malformed.';
  const CALENDAR_REFUSED_BY_EXECUTE = `caldav: ${CALENDAR_MALFORMED}`;
  /** Execute runs on the same resources: the root and a typed calendar. */
  const run = (server: FakeCaldavServer, tool: string, args: Record<string, unknown>) =>
    caldavPlugin.execute(execCtx(server, resources), tool, args);

  const positions: [string, string, Record<string, unknown>, (value: string) => string, string][] =
    [
      [TOOL.getEvent, 'event_id', { calendar: 'work' }, eventRefusal, EVENT_REFUSED_BY_EXECUTE],
      [
        TOOL.updateEvent,
        'event_id',
        { calendar: 'work', etag: '"e1"', summary: 'x' },
        eventRefusal,
        EVENT_REFUSED_BY_EXECUTE,
      ],
      [
        TOOL.deleteEvent,
        'event_id',
        { calendar: 'work', etag: '"e1"' },
        eventRefusal,
        EVENT_REFUSED_BY_EXECUTE,
      ],
      [
        TOOL.listEvents,
        'calendar',
        { start: '2026-10-26', end: '2026-11-02' },
        () => CALENDAR_MALFORMED,
        CALENDAR_REFUSED_BY_EXECUTE,
      ],
      [
        TOOL.getEvent,
        'calendar',
        { event_id: 'evt-1.ics' },
        () => CALENDAR_MALFORMED,
        CALENDAR_REFUSED_BY_EXECUTE,
      ],
      [
        TOOL.createEvent,
        'calendar',
        { summary: 's', start: '2026-10-27T09:00:00Z', end: '2026-10-27T10:00:00Z' },
        () => CALENDAR_MALFORMED,
        CALENDAR_REFUSED_BY_EXECUTE,
      ],
    ];

  test('a valid event id on the calendar is one part, the root being there', () => {
    expect(partsOf(TOOL.getEvent, { calendar: 'work', event_id: 'evt-1.ics' }, resources)).toEqual({
      parts: [{ type: CALENDAR_TYPE, resource: 'work', action: ACTION.readEvents }],
    });
  });

  test('a valid calendar reaches the server with the same resources', async () => {
    const server = plainServer();
    const result = await run(server, TOOL.listEvents, {
      calendar: 'work',
      start: '2026-10-26',
      end: '2026-11-02',
    });
    expect(result.isError).toBeUndefined();
    expect(server.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'REPORT https://cal.example.com/dav/calendars/ada/work/',
    ]);
  });

  test.each(positions)(
    '%s %s : every hostile value is refused by the split, nothing sent by execute',
    async (tool, argument, rest, refusal, refusedByExecute) => {
      for (const value of HOSTILE) {
        const at = JSON.stringify(value);
        const args = { ...rest, [argument]: value };
        expect(partsOf(tool, args, resources), at).toEqual({ declined: refusal(value) });
        const server = plainServer();
        expect(await refusalText(run(server, tool, args)), at).toBe(refusedByExecute);
        expect(server.requests, at).toEqual([]);
      }
    },
  );

  test('an etag with a line break is refused on both sides', async () => {
    const args = { calendar: 'work', event_id: 'evt-1.ics', etag: '"e1"\r\nX-Injected: 1' };
    expect(partsOf(TOOL.deleteEvent, args, resources)).toEqual({
      declined: 'etag: malformed (the etag get_event or list_events returned).',
    });
    const server = plainServer();
    expect(await refusalText(run(server, TOOL.deleteEvent, args))).toBe(
      'caldav: etag: missing or malformed.',
    );
    expect(server.requests).toEqual([]);
  });

  test('the SDK proof : every sample, every string argument', async () => {
    const report = await assertIdentifiersRefused(caldavPlugin, SAMPLES, {
      resources,
      context: (fetch, resources) => ({ credential: secret(), fetch, resources }),
    });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getEvent, argument: 'event_id' });
  });
});
