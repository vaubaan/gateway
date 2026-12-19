/**
 * The demo data and use cases of the `caldav` plugin (SDK 6, `definePluginDemo`): what the test
 * kit replays to size the default limits (risk model §4.6). Invented: Ada, who runs a small
 * architecture studio on a Fastmail-like server, her work and home calendars; no real person
 * or company. The calendars carry the lists discovery writes and the owner edits (the studio's
 * domain, one partner firm, one contractor); each person a write concerns is an attendee.
 *
 * A busy day is a heavy day of one assistant agent on her account: the week looked at, a
 * quarter's site visits reviewed, meetings set with colleagues, partners and clients, a meeting
 * moved, a cancelled one removed.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, CALENDAR_TYPE, TOOL } from './identity.ts';

const HOME = 'https://dav.mailbox-demo.example/dav/calendars/user/ada@atelier-quai.example/';
const zoning = {
  account_addresses: ['ada@atelier-quai.example'],
  internal_domains: ['atelier-quai.example'],
  allowlist_domains: ['bureau-structure.example'],
  allowlist_addresses: ['leo@menuiserie-roux.example'],
};
const calendar = (ref: string, name: string) => ({
  type: CALENDAR_TYPE,
  ref,
  name,
  parent: HOME,
  metadata: { href: `${HOME}${ref}/`, ...zoning },
});
const week = { calendar: 'work', start: '2026-12-21', end: '2026-12-28' };
const at = { start: '2026-12-22T09:00:00Z', end: '2026-12-22T10:00:00Z' };
const target = { calendar: 'work', event_id: 'site-visit-12.ics', etag: '"7a1-2b"' };

export const caldavDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: HOME, name: 'ada@atelier-quai.example (dav.mailbox-demo.example)' },
    calendar('work', 'Work'),
    calendar('home', 'Home'),
  ],
  useCases: [
    {
      id: 'look-at-the-week',
      title: 'Look at the week on both calendars and open a meeting',
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.listCalendars, args: {} },
        { tool: TOOL.listEvents, args: week },
        { tool: TOOL.listEvents, args: { ...week, calendar: 'home' } },
        { tool: TOOL.getEvent, args: { calendar: 'work', event_id: 'site-visit-12.ics' } },
      ],
    },
    {
      id: 'review-the-quarter',
      title: "Review a quarter's site visits",
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.listEvents,
          args: { calendar: 'work', start: '2026-10-01', end: '2026-12-31' },
        },
      ],
    },
    {
      id: 'block-time-alone',
      title: 'Block time for drawing, for the account alone',
      runsPerBusyDay: 2,
      calls: [{ tool: TOOL.createEvent, args: { calendar: 'work', summary: 'Drawings', ...at } }],
    },
    {
      id: 'meet-the-studio',
      title: 'Set a meeting with colleagues of the studio',
      runsPerBusyDay: 3,
      calls: [
        {
          tool: TOOL.createEvent,
          args: {
            calendar: 'work',
            summary: 'Studio review',
            ...at,
            attendees: ['ines@atelier-quai.example'],
          },
        },
      ],
    },
    {
      id: 'meet-a-partner',
      title: 'Set a site meeting with the structural engineers',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.createEvent,
          args: {
            calendar: 'work',
            summary: 'Site: beams',
            ...at,
            attendees: ['marc@bureau-structure.example'],
          },
        },
      ],
    },
    {
      id: 'meet-a-client',
      title: 'Set a first meeting with a new client',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.createEvent,
          args: {
            calendar: 'work',
            summary: 'Maison Vidal: first visit',
            ...at,
            attendees: ['claire.vidal@post-demo.example'],
          },
        },
      ],
    },
    {
      id: 'move-a-meeting',
      title: 'Move a site visit, its attendees told',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.getEvent, args: { calendar: 'work', event_id: 'site-visit-12.ics' } },
        {
          tool: TOOL.updateEvent,
          args: { ...target, ...at, attendees: ['ines@atelier-quai.example'] },
        },
      ],
    },
    {
      id: 'remove-a-cancelled-meeting',
      title: 'Remove a meeting the account alone was in',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.deleteEvent, args: target }],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default caldavDemo;
