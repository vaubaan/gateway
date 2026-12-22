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

import { caldavPlugin } from '../../src/index.ts';
import { TOOL } from '../../src/identity.ts';
import { plainServer } from './fake-caldav.ts';
import { execCtx, secret, work } from './fixtures.ts';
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
  const positions: [string, string, Record<string, unknown>][] = [
    [TOOL.getEvent, 'event_id', {}],
    [TOOL.updateEvent, 'event_id', { etag: '"e1"', summary: 'x' }],
    [TOOL.deleteEvent, 'event_id', { etag: '"e1"' }],
    [TOOL.listEvents, 'calendar', { start: '2026-10-26', end: '2026-11-02' }],
    [TOOL.getEvent, 'calendar', { event_id: 'evt-1.ics' }],
    [
      TOOL.createEvent,
      'calendar',
      { summary: 's', start: '2026-10-27T09:00:00Z', end: '2026-10-27T10:00:00Z' },
    ],
  ];

  test.each(positions)(
    '%s %s : every hostile value is refused by the split, nothing sent by execute',
    async (tool, argument, rest) => {
      for (const value of HOSTILE) {
        const at = JSON.stringify(value);
        const args = { ...rest, [argument]: value };
        expect('declined' in partsOf(tool, args, [work]), at).toBe(true);
        const server = plainServer();
        await refusalText(caldavPlugin.execute(execCtx(server), tool, args));
        expect(server.requests, at).toEqual([]);
      }
    },
  );

  test('an etag with a line break is refused on both sides', async () => {
    const args = { event_id: 'evt-1.ics', etag: '"e1"\r\nX-Injected: 1' };
    expect('declined' in partsOf(TOOL.deleteEvent, args, [work])).toBe(true);
    const server = plainServer();
    await refusalText(caldavPlugin.execute(execCtx(server), TOOL.deleteEvent, args));
    expect(server.requests).toEqual([]);
  });

  test('the SDK proof : every sample, every string argument', async () => {
    const report = await assertIdentifiersRefused(caldavPlugin, SAMPLES, {
      resources: [work],
      context: (fetch, resources) => ({ credential: secret(), fetch, resources }),
    });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getEvent, argument: 'event_id' });
  });
});
