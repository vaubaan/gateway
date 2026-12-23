/**
 * Execution of the calendar tools and discovery against a mock of Microsoft
 * Graph: events addressed under the calendar the call names, times in UTC,
 * the attendees merged on an update, the answer to an invitation,
 * `suggest_time` over getSchedule, and the mailbox discovery keeps.
 */
import { describe, expect, test } from 'vitest';

import { CredentialRefusal, UpstreamHttpError } from '@vaubaan/plugin-sdk';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { discoveredList } from '@vaubaan/plugin-sdk';

import { mergedAttendees } from '../../src/calendar.ts';
import {
  NO_ADDRESS,
  PROFILE_REFUSED,
  discoverOutlookResources,
  executeOutlook,
  mailboxResource,
} from '../../src/execute.ts';
import { EXAMPLE_ACCOUNT, EXAMPLE_DEFAULT_CALENDAR, EXAMPLE_MAILBOX } from '../../src/examples.ts';
import { SERVICE_ID, TOOL } from '../../src/identity.ts';
import { MAILBOX_MISSING } from '../../src/mission-resources.ts';
import { ACCOUNT, CALENDAR, EVENT, context, mailbox, requestOf } from './fixtures.ts';

function json(result: { readonly content: readonly { type: string; text?: string }[] }): unknown {
  const [first] = result.content;
  return JSON.parse(first?.type === 'text' ? (first.text ?? '') : 'null') as unknown;
}

const range = { start: '2026-11-05T08:00:00+01:00', end: '2026-11-05T18:00:00Z' };

describe('reads', () => {
  test('list_calendars', async () => {
    const fetch = mockFetch([{ method: 'GET', url: () => true, body: { value: [] } }]);
    await executeOutlook(context(fetch), TOOL.listCalendars, {});
    expect(requestOf(fetch.calls[0]!)).toMatchObject({
      path: '/me/calendars',
      query: { $top: '100', $select: 'id,name,isDefaultCalendar,canEdit,owner' },
    });
  });

  test('list_events: the calendar view of the default calendar or a named one, UTC, ordered', async () => {
    const fetch = mockFetch([{ method: 'GET', url: () => true, body: { value: [] } }]);
    await executeOutlook(context(fetch), TOOL.listEvents, { calendar: 'default', ...range });
    await executeOutlook(context(fetch), TOOL.listEvents, { ...range, calendar: CALENDAR, top: 5 });
    expect(requestOf(fetch.calls[0]!)).toMatchObject({
      path: '/me/calendar/calendarView',
      query: {
        startDateTime: '2026-11-05T07:00:00.000Z',
        endDateTime: '2026-11-05T18:00:00.000Z',
        $top: '50',
        $orderby: 'start/dateTime',
      },
    });
    expect(fetch.calls[0]?.headers.prefer).toBe('IdType="ImmutableId", outlook.timezone="UTC"');
    expect(requestOf(fetch.calls[1]!)).toMatchObject({
      path: `/me/calendars/${CALENDAR}/calendarView`,
      query: { $top: '5' },
    });
  });

  test("search_events: a contains() filter with the quote doubled, or the range's subjects", async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: () => true,
        body: { value: [{ subject: "Bob's review" }, { subject: 'Lunch' }] },
      },
    ]);
    await executeOutlook(context(fetch), TOOL.searchEvents, { calendar: 'default', text: "Bob's" });
    expect(requestOf(fetch.calls[0]!)).toMatchObject({
      path: '/me/calendar/events',
      query: { $filter: "contains(subject,'Bob''s')" },
    });
    const result = await executeOutlook(context(fetch), TOOL.searchEvents, {
      calendar: 'default',
      text: 'REVIEW',
      ...range,
    });
    expect(requestOf(fetch.calls[1]!).path).toBe('/me/calendar/calendarView');
    expect((json(result) as { value: unknown[] }).value).toEqual([{ subject: "Bob's review" }]);
  });

  test('get_event: under its calendar, never /me/events', async () => {
    const fetch = mockFetch([{ method: 'GET', url: () => true, body: { id: EVENT } }]);
    await executeOutlook(context(fetch), TOOL.getEvent, { event_id: EVENT, calendar: CALENDAR });
    expect(requestOf(fetch.calls[0]!).path).toBe(`/me/calendars/${CALENDAR}/events/${EVENT}`);
  });
});

describe('suggest_time', () => {
  test('getSchedule for the account and the people; busy items subtracted, unknown people named', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: () => true,
        body: {
          value: [
            {
              scheduleId: ACCOUNT,
              scheduleItems: [
                {
                  status: 'busy',
                  start: { dateTime: '2026-11-05T08:00:00.0000000' },
                  end: { dateTime: '2026-11-05T12:00:00.0000000' },
                },
                {
                  status: 'free',
                  start: { dateTime: '2026-11-05T12:00:00' },
                  end: { dateTime: '2026-11-05T18:00:00' },
                },
              ],
            },
            {
              scheduleId: 'bob@contoso.example',
              scheduleItems: [
                {
                  status: 'tentative',
                  start: { dateTime: '2026-11-05T13:00:00' },
                  end: { dateTime: '2026-11-05T14:00:00' },
                },
              ],
            },
            { scheduleId: 'zoe@else.example', error: { message: 'not found' } },
          ],
        },
      },
    ]);
    const result = await executeOutlook(context(fetch), TOOL.suggestTime, {
      attendees: ['Bob@Contoso.example', 'zoe@else.example'],
      start: '2026-11-05T08:00:00Z',
      end: '2026-11-05T18:00:00Z',
      duration_minutes: 60,
      max_suggestions: 5,
    });
    expect(requestOf(fetch.calls[0]!).path).toBe('/me/calendar/getSchedule');
    expect(fetch.calls[0]?.json).toEqual({
      schedules: [ACCOUNT, 'bob@contoso.example', 'zoe@else.example'],
      startTime: { dateTime: '2026-11-05T08:00:00', timeZone: 'UTC' },
      endTime: { dateTime: '2026-11-05T18:00:00', timeZone: 'UTC' },
      availabilityViewInterval: 15,
    });
    expect(json(result)).toMatchObject({
      durationMinutes: 60,
      freeSlots: [
        { start: '2026-11-05T12:00:00.000Z', end: '2026-11-05T13:00:00.000Z' },
        { start: '2026-11-05T14:00:00.000Z', end: '2026-11-05T18:00:00.000Z' },
      ],
      availabilityUnknown: ['zoe@else.example'],
    });
  });

  test('root alone: the account itself is asked about, its address read from the account (GET /me)', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: (u) => new URL(u).pathname.endsWith('/me'),
        body: { mail: null, userPrincipalName: 'Alice@Contoso.example' },
      },
      { method: 'POST', url: () => true, body: { value: [] } },
    ]);
    await executeOutlook(context(fetch, []), TOOL.suggestTime, {
      attendees: ['bob@contoso.example'],
      start: '2026-11-05T08:00:00Z',
      end: '2026-11-05T18:00:00Z',
    });
    expect(requestOf(fetch.calls[0]!)).toMatchObject({
      path: '/me',
      query: { $select: 'mail,userPrincipalName' },
    });
    expect(requestOf(fetch.calls[1]!).path).toBe('/me/calendar/getSchedule');
    expect((fetch.calls[1]?.json as { schedules: string[] }).schedules).toEqual([
      ACCOUNT,
      'bob@contoso.example',
    ]);
  });
});

describe('writes', () => {
  test('create_event: UTC from an offset, attendees as required, the answer without the body', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: () => true,
        body: { id: EVENT, subject: 'Sync', body: { content: 'agenda' } },
      },
    ]);
    const result = await executeOutlook(context(fetch), TOOL.createEvent, {
      calendar: 'default',
      subject: 'Sync',
      start: '2026-11-05T10:00:00+01:00',
      end: '2026-11-05T11:00:00+01:00',
      body: 'Agenda',
      location: 'Room 2',
      attendees: ['Bob@Contoso.example'],
    });
    expect(requestOf(fetch.calls[0]!).path).toBe('/me/calendar/events');
    expect(fetch.calls[0]?.json).toEqual({
      subject: 'Sync',
      body: { contentType: 'text', content: 'Agenda' },
      location: { displayName: 'Room 2' },
      start: { dateTime: '2026-11-05T09:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-11-05T10:00:00', timeZone: 'UTC' },
      attendees: [{ emailAddress: { address: 'bob@contoso.example' }, type: 'required' }],
    });
    expect(json(result)).toEqual({ id: EVENT, subject: 'Sync' });
  });

  test('create_event: local times keep their time zone', async () => {
    const fetch = mockFetch([{ method: 'POST', url: () => true, body: { id: EVENT } }]);
    await executeOutlook(context(fetch), TOOL.createEvent, {
      calendar: CALENDAR,
      subject: 'Focus',
      start: '2026-11-05T10:00',
      end: '2026-11-05T11:30',
      time_zone: 'Romance Standard Time',
    });
    expect(requestOf(fetch.calls[0]!).path).toBe(`/me/calendars/${CALENDAR}/events`);
    expect(fetch.calls[0]?.json).toMatchObject({
      start: { dateTime: '2026-11-05T10:00:00', timeZone: 'Romance Standard Time' },
      end: { dateTime: '2026-11-05T11:30:00', timeZone: 'Romance Standard Time' },
      attendees: [],
    });
  });

  test('update_event with attendees: read, merged, patched', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: () => true,
        body: {
          attendees: [
            { emailAddress: { address: 'Bob@Contoso.example', name: 'Bob' }, type: 'required' },
            { emailAddress: { address: 'carol@customer.example' }, type: 'optional' },
          ],
        },
      },
      { method: 'PATCH', url: () => true, body: { id: EVENT } },
    ]);
    await executeOutlook(context(fetch), TOOL.updateEvent, {
      calendar: 'default',
      event_id: EVENT,
      added_attendees: ['dan@partner.example', 'bob@contoso.example'],
      removed_attendee_emails: ['carol@customer.example'],
    });
    expect(fetch.calls.map((c) => `${c.method} ${requestOf(c).path}`)).toEqual([
      `GET /me/calendar/events/${EVENT}`,
      `PATCH /me/calendar/events/${EVENT}`,
    ]);
    expect(fetch.calls[1]?.json).toEqual({
      attendees: [
        { emailAddress: { address: 'Bob@Contoso.example' }, type: 'required' },
        { emailAddress: { address: 'dan@partner.example' }, type: 'required' },
      ],
    });
  });

  test('update_event without attendees: one PATCH of the fields given', async () => {
    const fetch = mockFetch([{ method: 'PATCH', url: () => true, body: { id: EVENT } }]);
    await executeOutlook(context(fetch), TOOL.updateEvent, {
      calendar: 'default',
      event_id: EVENT,
      subject: 'Moved',
    });
    expect(fetch.calls).toHaveLength(1);
    expect(fetch.calls[0]?.json).toEqual({ subject: 'Moved' });
  });

  test('delete_event and respond_to_event', async () => {
    const fetch = mockFetch([
      { method: 'DELETE', url: () => true, status: 204 },
      { method: 'POST', url: () => true, status: 202 },
    ]);
    const deleted = await executeOutlook(context(fetch), TOOL.deleteEvent, {
      calendar: 'default',
      event_id: EVENT,
    });
    expect(json(deleted)).toEqual({ deleted: true, event_id: EVENT });
    const answered = await executeOutlook(context(fetch), TOOL.respondToEvent, {
      calendar: 'default',
      event_id: EVENT,
      response: 'tentative',
      comment: 'Maybe',
    });
    expect(requestOf(fetch.calls[1]!).path).toBe(`/me/calendar/events/${EVENT}/tentativelyAccept`);
    expect(fetch.calls[1]?.json).toEqual({ comment: 'Maybe', sendResponse: false });
    expect(json(answered)).toEqual({
      event_id: EVENT,
      response: 'tentative',
      sent_to_organizer: false,
    });
  });

  test('mergedAttendees keeps the current ones, drops the removed, adds the new once', () => {
    expect(
      mergedAttendees(
        [{ emailAddress: { address: 'A@x.example' }, type: 'optional' }],
        ['a@x.example', 'b@x.example'],
        [],
      ),
    ).toEqual([
      { emailAddress: { address: 'A@x.example' }, type: 'optional' },
      { emailAddress: { address: 'b@x.example' }, type: 'required' },
    ]);
  });

  test('a service failure is thrown', async () => {
    const fetch = mockFetch([
      { url: () => true, status: 404, body: { error: { code: 'ErrorItemNotFound' } } },
    ]);
    await expect(
      executeOutlook(context(fetch), TOOL.deleteEvent, { calendar: 'default', event_id: EVENT }),
    ).rejects.toBeInstanceOf(UpstreamHttpError);
  });
});

describe('discovery', () => {
  test('the account (the root, ref its Graph id, carrying its address and default calendar), its mailbox from /me, then each calendar carrying the account: the address as ref, its domain internal', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: (u) => new URL(u).pathname.endsWith('/me'),
        body: {
          id: 'u1',
          displayName: 'Alice Martin',
          mail: 'Alice@Contoso.example',
          userPrincipalName: 'alice@contoso.onmicrosoft.com',
        },
      },
      {
        method: 'GET',
        url: (u) => new URL(u).pathname.endsWith('/me/calendars'),
        body: {
          value: [
            { id: 'AAMkDefaultCal', name: 'Calendar', isDefaultCalendar: true },
            { id: 'AAMkTeamCal', name: 'Équipe produit', isDefaultCalendar: false },
            { id: 'not an id!', name: 'Broken' },
          ],
        },
      },
    ]);
    const resources = await discoverOutlookResources(context(fetch));
    expect(requestOf(fetch.calls[0]!)).toMatchObject({
      path: '/me',
      query: { $select: 'id,displayName,mail,userPrincipalName' },
    });
    expect(requestOf(fetch.calls[1]!)).toMatchObject({
      path: '/me/calendars',
      query: { $select: 'id,name,isDefaultCalendar', $top: '100' },
    });
    expect(resources).toEqual([
      {
        service: SERVICE_ID,
        ref: 'u1',
        displayName: 'alice@contoso.example',
        type: 'account',
        // What a call resolves from the root: the one mailbox, the default calendar.
        metadata: { account_email: 'alice@contoso.example', default_calendar: 'AAMkDefaultCal' },
      },
      {
        service: SERVICE_ID,
        ref: 'alice~contoso.example',
        displayName: 'Alice Martin <alice@contoso.example>',
        level: 'mailbox',
        type: 'mailbox',
        parent: 'u1',
        metadata: {
          account_email: 'alice@contoso.example',
          internal_domains: ['contoso.example'],
          allowlist_domains: [],
          allowlist_addresses: [],
        },
      },
      {
        service: SERVICE_ID,
        ref: 'AAMkDefaultCal',
        displayName: 'Calendar',
        level: 'calendar',
        type: 'calendar',
        parent: 'u1',
        metadata: {
          account_email: 'alice@contoso.example',
          internal_domains: ['contoso.example'],
          default: true,
        },
      },
      {
        service: SERVICE_ID,
        ref: 'AAMkTeamCal',
        displayName: 'Équipe produit',
        level: 'calendar',
        type: 'calendar',
        parent: 'u1',
        metadata: {
          account_email: 'alice@contoso.example',
          internal_domains: ['contoso.example'],
          default: false,
        },
      },
    ]);
  });

  test('calendars past one page: flagged truncated, the listed ones kept; one page: a plain list', async () => {
    const discover = (calendars: Record<string, unknown>) =>
      discoverOutlookResources(
        context(
          mockFetch([
            {
              url: (u) => new URL(u).pathname.endsWith('/me'),
              body: { id: 'u1', mail: 'alice@contoso.example' },
            },
            { url: (u) => new URL(u).pathname.endsWith('/me/calendars'), body: calendars },
          ]),
        ),
      );
    const value = [{ id: 'AAMkDefaultCal', name: 'Calendar', isDefaultCalendar: true }];
    const cut = await discover({
      value,
      '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendars?$skip=100',
    });
    expect(cut).toMatchObject({ truncated: true });
    expect(discoveredList(cut).resources.map((r) => r.ref)).toEqual([
      'u1',
      'alice~contoso.example',
      'AAMkDefaultCal',
    ]);
    expect(Array.isArray(await discover({ value }))).toBe(true);
    expect(Array.isArray(await discover({ value, '@odata.nextLink': '' }))).toBe(true);
  });

  test('a personal account: mail null, the userPrincipalName, a consumer domain not internal', () => {
    expect(
      mailboxResource({ mail: null, userPrincipalName: 'bob@outlook.com', displayName: '' }),
    ).toMatchObject({
      ref: 'bob~outlook.com',
      displayName: 'bob@outlook.com',
      metadata: { internal_domains: [] },
    });
    expect(mailboxResource({ mail: 'x@gmail.com' }).metadata).toMatchObject({
      internal_domains: [],
    });
  });

  test('no address, a refused profile, missing permissions: refused in the gateway’s words', async () => {
    expect(() => mailboxResource({ mail: 'nobody', userPrincipalName: 'x' })).toThrow(NO_ADDRESS);
    const forbidden = mockFetch([
      { url: () => true, status: 403, body: { error: { code: 'ErrorAccessDenied' } } },
    ]);
    await expect(discoverOutlookResources(context(forbidden))).rejects.toThrow(PROFILE_REFUSED);
    const none = mockFetch([]);
    await expect(
      discoverOutlookResources(context(none, [mailbox], ['openid', 'User.Read'])),
    ).rejects.toBeInstanceOf(CredentialRefusal);
    expect(none.calls).toHaveLength(0);
  });

  test('a display name is bounded and printable', () => {
    const r = mailboxResource({ mail: ACCOUNT, displayName: `A\u0007${'b'.repeat(300)}` });
    expect(r.displayName.startsWith('A b')).toBe(true);
    expect(r.displayName.length).toBeLessThan(150);
  });
});

describe('a mission that holds the calendar or the mailbox without the root', () => {
  // execute receives the reached resources, and the account's root read-only in ctx.root
  // whether or not the mission picks it (Refacto, 2026-12-21; guide plugin-sdk-6-porting).
  const held = [EXAMPLE_MAILBOX, EXAMPLE_DEFAULT_CALENDAR];
  const range = { start: '2026-11-05T08:00:00Z', end: '2026-11-05T18:00:00Z' };

  test("'default' resolves from the root's default_calendar that the host passes to execute", async () => {
    const fetch = mockFetch([{ method: 'GET', url: () => true, body: { value: [] } }]);
    const ctx = { ...context(fetch, held), root: EXAMPLE_ACCOUNT };
    const result = await executeOutlook(ctx, TOOL.listEvents, { calendar: 'default', ...range });
    expect(result.isError ?? false).toBe(false);
    expect(requestOf(fetch.calls[0]!).path).toBe('/me/calendar/calendarView');
    expect(ctx.resources).toEqual(held);

    const none = mockFetch([]);
    const bare = { ...context(none, held), root: null };
    const refused = await executeOutlook(bare, TOOL.listEvents, { calendar: 'default', ...range });
    expect(refused.isError).toBe(true);
    expect(none.calls).toHaveLength(0);
  });

  test("a mail call without mailbox resolves from the root's account_email passed to execute", async () => {
    const fetch = mockFetch([{ method: 'GET', url: () => true, body: { value: [] } }]);
    const ctx = { ...context(fetch, held), root: EXAMPLE_ACCOUNT };
    const result = await executeOutlook(ctx, TOOL.listFolders, {});
    expect(result.isError ?? false).toBe(false);
    expect(fetch.calls).toHaveLength(1);

    const none = mockFetch([]);
    const bare = { ...context(none, held), root: null };
    const refused = await executeOutlook(bare, TOOL.listFolders, {});
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain(MAILBOX_MISSING);
    expect(none.calls).toHaveLength(0);
  });
});
