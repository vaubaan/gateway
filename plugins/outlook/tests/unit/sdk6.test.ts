/**
 * The `outlook` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the Microsoft account as the root, the mailbox and each calendar under it; the porting table;
 * the use cases replayed on the demo data under the default limits. A wrong split is a security
 * hole (risk model §7). Decision A: who a mail is from or to is a correspondent, who an event
 * invites an attendee, sorted by the user's rules; the zoning lists become labels.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import {
  assertPartsCoverage,
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertUseCases,
  demoResources,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import outlookDemo from '../../src/demo.ts';
import outlookPlugin, { ACTION, classifyOutlook, partsOfOutlook } from '../../src/index.ts';
import { TOOL } from '../../src/identity.ts';
import { context } from './fixtures.ts';

const resources = demoResources(outlookPlugin, outlookDemo);
const ROOT = '9b0f1c2e-4d5a-4f6b-8c7d-1e2f3a4b5c6d';
const MAILBOX = 'ines~brightwell.example';
const CALENDAR = 'AAMkBrIgHtWeLlCaL';
// Under the mailbox or a calendar, neither the root: the ref is `<parent>:<address>`.
const person = (type: string, action: string, address: string) => ({
  type,
  resource: `${type === 'attendee' ? CALENDAR : MAILBOX}:${address}`,
  action,
  fields: { domain: address.slice(address.indexOf('@') + 1) },
});

/** The reason parts declines a call with, and that execute answers it with that reason, sending nothing. */
const declinedBoth = async (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfOutlook(tool, args, resources);
  if (!('declined' in outcome)) throw new Error(`${tool}: split, expected a decline`);
  const fetch = mockFetch([]);
  const result = await outlookPlugin.execute(context(fetch, resources), tool, args);
  expect(fetch.calls, tool).toHaveLength(0);
  expect(result.isError, tool).toBe(true);
  expect((result.content[0] as { text: string }).text, tool).toBe(outcome.declined);
  return outcome.declined;
};

describe('outlook in SDK 6', () => {
  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(outlookPlugin, outlookDemo);
  });

  it("sends the account's own address to self by a default rule, no built-in correspondent", () => {
    for (const id of ['correspondent', 'attendee']) {
      expect(outlookPlugin.resourceTypes?.find((t) => t.id === id)?.defaultRules).toEqual([
        {
          label: 'self',
          operator: 'and',
          when: [{ field: 'name', from: { metadata: 'account_email' } }],
        },
      ]);
    }
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(outlookPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(outlookPlugin)).not.toThrow();
  });

  it('replays its use cases on its demo data, every action reached, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(outlookPlugin, outlookDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('reads from the one sender a search names, and from anyone otherwise', () => {
    expect(
      partsOfOutlook(TOOL.searchMessages, { query: 'from:Bob@Contoso.example' }, resources),
    ).toEqual({
      parts: [
        { type: 'mailbox', resource: MAILBOX, action: ACTION.readMailbox },
        person('correspondent', ACTION.readFrom, 'bob@contoso.example'),
      ],
    });
    const actions = (tool: string, args: Record<string, unknown>) => {
      const outcome = partsOfOutlook(tool, args, resources);
      return 'declined' in outcome ? outcome.declined : outcome.parts.map((p) => p.action);
    };
    expect(actions(TOOL.searchMessages, { query: 'invoice' })).toEqual([
      ACTION.readMailbox,
      ACTION.readAnySender,
      ACTION.bulkRead,
    ]);
    expect(actions(TOOL.getMessage, { message_id: 'AAMkM1' })).toEqual([
      ACTION.readMailbox,
      ACTION.readAnySender,
    ]);
  });

  it('drafts and sends to each recipient, a stranger included, and lets the rules decide', () => {
    const args = {
      to: ['Carol@Customer.example'],
      cc: ['bob@contoso.example'],
      subject: 's',
      body: 'b',
    };
    expect(partsOfOutlook(TOOL.createDraft, args, resources)).toEqual({
      parts: [
        { type: 'mailbox', resource: MAILBOX, action: ACTION.draftWrite },
        person('correspondent', ACTION.draftTo, 'carol@customer.example'),
        person('correspondent', ACTION.draftTo, 'bob@contoso.example'),
      ],
    });
    expect(
      partsOfOutlook(TOOL.sendMessage, { ...args, bcc: ['carol@customer.example'] }, resources),
    ).toEqual({
      parts: [
        person('correspondent', ACTION.sendTo, 'carol@customer.example'),
        person('correspondent', ACTION.sendTo, 'bob@contoso.example'),
      ],
    });
    // The 5.x classifier still refuses a draft outside its zoning lists.
    expect(
      classifyOutlook(
        TOOL.createDraft,
        { to: ['eve@elsewhere.example'], subject: 's', body: 'b' },
        resources,
      ),
    ).toHaveProperty('denied');
  });

  it('reads the message a reply draft quotes, read-mailbox and read-any-sender as get_message, and a plain draft reads nothing', () => {
    // The source of a copy is read (risk model §2.1): the reply quotes `message_id`.
    expect(
      partsOfOutlook(
        TOOL.createReplyDraft,
        { message_id: 'AAMkMsG1', body: 'ok', to: ['Carol@Customer.example'] },
        resources,
      ),
    ).toEqual({
      parts: [
        { type: 'mailbox', resource: MAILBOX, action: ACTION.draftWrite },
        { type: 'mailbox', resource: MAILBOX, action: ACTION.readMailbox },
        { type: 'mailbox', resource: MAILBOX, action: ACTION.readAnySender },
        person('correspondent', ACTION.draftTo, 'carol@customer.example'),
      ],
    });
    const draft = partsOfOutlook(
      TOOL.createDraft,
      { to: ['carol@customer.example'], subject: 's', body: 'b' },
      resources,
    );
    expect('parts' in draft && draft.parts.map((p) => p.action)).not.toContain(
      ACTION.readAnySender,
    );
    expect(outlookPlugin.toolActions?.[TOOL.createReplyDraft]).toEqual([
      ACTION.draftWrite,
      ACTION.readMailbox,
      ACTION.readAnySender,
      ACTION.draftTo,
    ]);
  });

  it('invites each attendee an event adds, never the account itself', () => {
    const at = {
      start: '2026-12-21T09:00:00',
      end: '2026-12-21T10:00:00',
      time_zone: 'Europe/Paris',
    };
    const outcome = partsOfOutlook(
      TOOL.createEvent,
      {
        calendar: CALENDAR,
        subject: 'Review',
        ...at,
        attendees: ['dan@partner.example', 'ines@brightwell.example'],
      },
      resources,
    );
    expect(outcome).toEqual({
      parts: [
        { type: 'calendar', resource: CALENDAR, action: ACTION.eventCreate },
        person('attendee', ACTION.invite, 'dan@partner.example'),
      ],
    });
  });

  it('lists the calendars and reads free/busy on the root, the account itself', () => {
    expect(partsOfOutlook(TOOL.listCalendars, {}, resources)).toEqual({
      parts: [{ type: 'account', resource: ROOT, action: ACTION.calendarList }],
    });
    const withoutRoot = resources.filter((r) => r.type !== 'account');
    expect(partsOfOutlook(TOOL.listCalendars, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });

  it('acts on the mailbox for mail and on the named calendar for events', () => {
    expect(partsOfOutlook(TOOL.createFolder, { name: 'Clients' }, resources)).toEqual({
      parts: [{ type: 'mailbox', resource: MAILBOX, action: ACTION.folderCreate }],
    });
    expect(
      partsOfOutlook(TOOL.deleteEvent, { calendar: CALENDAR, event_id: 'AAMkE1' }, resources),
    ).toEqual({
      parts: [
        { type: 'calendar', resource: CALENDAR, action: ACTION.eventDelete },
        { type: 'calendar', resource: CALENDAR, action: ACTION.notifyGuests },
      ],
    });
  });

  it('never takes the root for a mailbox or a calendar', () => {
    expect(
      partsOfOutlook(
        TOOL.listEvents,
        { calendar: ROOT, start: '2026-12-21T08:00:00Z', end: '2026-12-21T18:00:00Z' },
        resources,
      ),
    ).toHaveProperty('declined');
    expect(partsOfOutlook(TOOL.listFolders, { mailbox: ROOT }, resources)).toHaveProperty(
      'declined',
    );
  });
});

describe('outlook in SDK 6: what the actions say', () => {
  it('no action label or reason speaks of zones; describe_zones points to the catalog', () => {
    const actions = outlookPlugin.actions ?? [];
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) {
      // The tool keeps its name; what the action says around it names no zone.
      const said = `${action.id}: ${action.label} — ${action.reason}`.replaceAll(
        /\w*describe_zones/g,
        'the tool',
      );
      expect(said).not.toMatch(/zon(e|ing)/i);
    }
    const readMailbox = actions.find((action) => action.id === ACTION.readMailbox);
    expect(readMailbox?.reason).toContain("mission's catalog for the labels of the correspondents");
  });
});

describe('outlook in SDK 6: what the mail tools and the summary say', () => {
  it('a draft or a send says each recipient is a part decided on its label, and names no zone', () => {
    for (const name of [TOOL.createDraft, TOOL.createReplyDraft, TOOL.sendMessage]) {
      const description = outlookPlugin.tools.find((t) => t.name === name)?.description ?? '';
      expect(description).not.toMatch(/zon(e|ing)|worst|allow-?list|internal domains/i);
      expect(description).toContain('is a part on its `correspondent` under the mailbox');
      expect(description).toContain("decided on the label the account's rules put it in");
      expect(description).toContain('one part per recipient; each must pass');
      expect(description).toContain('one no rule matches is Unsorted and receives nothing');
      expect(description).toContain('GET /mcp/catalog');
    }
  });

  it('the summary says each person is decided on its label, and names no zone', () => {
    const summary = outlookPlugin.summary ?? '';
    expect(summary).not.toMatch(/zon(e|ing)|worst|allow-?list|internal domains/i);
    expect(summary).toContain("decided on the label the owner's rules sort their address into");
  });

  it('declines a reply draft that names no To recipient, and execute sends none', async () => {
    expect(
      await declinedBoth(TOOL.createReplyDraft, { message_id: 'AAMkMsG1', body: 'ok', to: [] }),
    ).toBe('to: a reply draft names at least one recipient.');
  });

  it('declines top over 250, a free/busy of no one or of more than 20 people, and a duration under 5 minutes', async () => {
    const range = { start: '2026-12-21T08:00:00Z', end: '2026-12-21T18:00:00Z' };
    const people = '1 to 20 addresses besides this account (always included).';
    expect(await declinedBoth(TOOL.listEvents, { calendar: CALENDAR, ...range, top: 251 })).toBe(
      'top: at most 250.',
    );
    expect(await declinedBoth(TOOL.suggestTime, { attendees: [], ...range })).toBe(
      `attendees: ${people}`,
    );
    const many = Array.from({ length: 21 }, (_, i) => `p${i}@contoso.example`);
    expect(await declinedBoth(TOOL.suggestTime, { attendees: many, ...range })).toBe(
      `attendees: ${people}`,
    );
    expect(
      await declinedBoth(TOOL.suggestTime, {
        attendees: ['bob@contoso.example'],
        ...range,
        duration_minutes: 2,
      }),
    ).toBe('duration_minutes: at least 5.');
    // The bounds themselves pass: 250, 20 people besides the account, 5 minutes.
    for (const [tool, args] of [
      [TOOL.listEvents, { calendar: CALENDAR, ...range, top: 250 }],
      [TOOL.suggestTime, { attendees: many.slice(1), ...range, duration_minutes: 5 }],
    ] as const) {
      expect(partsOfOutlook(tool, args, resources), tool).toHaveProperty('parts');
    }
  });
});
