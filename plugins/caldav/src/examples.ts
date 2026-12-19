/**
 * Representative calls of every tool of the `caldav` service
 * (`ServicePlugin.examples`) : the samples the plugin's tests run through the
 * kit and the site classifies when it builds (ADR
 * plugin-contract-and-credential-spec, amendment 2026-11-05).
 *
 * One sample per branch that matters ; every risk of the catalog is reached.
 * Unless a sample names its own, it runs on the calendar `work` under the root.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, CALDAV_PLUGIN_ID, CALENDAR_TYPE, TOOL } from './identity.ts';

const HOME = 'https://cal.example.com/dav/calendars/ada/';

/** The account's root: the calendar home, as discovery lists it first. */
export const EXAMPLE_HOME: Resource = {
  service: CALDAV_PLUGIN_ID,
  ref: HOME,
  displayName: 'ada (cal.example.com)',
  type: ACCOUNT_TYPE,
};

/** A calendar resource as discovery returns it, zoned by its owner. */
function exampleCalendar(ref: string): Resource {
  return {
    service: CALDAV_PLUGIN_ID,
    ref,
    displayName: ref,
    type: CALENDAR_TYPE,
    parent: HOME,
    metadata: {
      href: `${HOME}${ref}/`,
      account_addresses: ['ada@example.com'],
      internal_domains: ['example.com'],
      allowlist_domains: ['partner.org'],
      allowlist_addresses: ['bob@vendor.io'],
    },
  };
}

export const EXAMPLE_WORK_CALENDAR = exampleCalendar('work');
export const EXAMPLE_HOME_CALENDAR = exampleCalendar('home');
/** A resource of another service : a mission holding no calendar. */
const FOREIGN_RESOURCE: Resource = {
  service: 'github',
  ref: 'acme/app',
  displayName: 'acme/app',
};

const RANGE = { calendar: 'work', start: '2026-10-26', end: '2026-11-02' };
const EVENT = {
  calendar: 'work',
  summary: 'Sync',
  start: '2026-10-27T09:00:00Z',
  end: '2026-10-27T10:00:00Z',
};
const TARGET = { calendar: 'work', event_id: 'evt-1.ics', etag: '"e1"' };

export const caldavExamples: ToolSamples = samplesOn([EXAMPLE_HOME, EXAMPLE_WORK_CALENDAR], {
  // On the root: an account holding no calendar lists none, and no refusal says so.
  [TOOL.listCalendars]: [{ args: {} }],
  [TOOL.listEvents]: [
    { args: RANGE },
    { args: { calendar: 'work', start: '2026-10-01', end: '2026-12-01', max_results: 200 } },
    // Two calendars: the call lists the one it names.
    { args: RANGE, resources: [EXAMPLE_HOME, EXAMPLE_WORK_CALENDAR, EXAMPLE_HOME_CALENDAR] },
    // No calendar named: never deduced, not even the account's only one.
    { args: { start: '2026-10-26', end: '2026-11-02' }, expectDenied: true },
    // A mission holding no calendar: the one named is not known, nothing said of the others.
    { args: RANGE, resources: [EXAMPLE_HOME, FOREIGN_RESOURCE], expectDenied: true },
    { args: { calendar: 'work', start: '2026-10-01', end: '2027-12-01' }, expectDenied: true },
  ],
  [TOOL.getEvent]: [
    { args: { calendar: 'work', event_id: 'evt-1.ics' } },
    { args: { calendar: 'work', event_id: 'abc@google.com.ics' } },
    { args: { calendar: 'work', event_id: '..' }, expectDenied: true },
  ],
  [TOOL.createEvent]: [
    { args: EVENT },
    { args: { ...EVENT, attendees: ['bob@example.com'] } },
    { args: { ...EVENT, attendees: ['carol@partner.org'] } },
    { args: { ...EVENT, attendees: ['mallory@evil.example'] } },
    { args: { ...EVENT, raw: 'BEGIN:VCALENDAR' }, expectDenied: true },
  ],
  [TOOL.updateEvent]: [
    { args: { ...TARGET, summary: 'x' } },
    {
      args: { ...TARGET, attendees: ['bob@example.com'], removed_attendees: ['carol@partner.org'] },
    },
    { args: { ...TARGET, attendees: ['bob@example.com'] } },
    { args: { ...TARGET, summary: 'x', removed_attendees: ['mallory@evil.example'] } },
    { args: { ...TARGET }, expectDenied: true },
  ],
  [TOOL.deleteEvent]: [
    { args: TARGET },
    { args: { ...TARGET, attendees: ['mallory@evil.example'] } },
    { args: { ...TARGET, attendees: ['bob@example.com'] } },
    { args: { ...TARGET, attendees: ['bob@vendor.io'] } },
    { args: { calendar: 'work', event_id: 'evt-1.ics' }, expectDenied: true },
  ],
});
