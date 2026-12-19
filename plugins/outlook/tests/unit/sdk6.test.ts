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
  assertDeclinesNameNothing,
  assertFieldsDescribeResources,
  assertPortingTable,
  assertUseCases,
  assertZoneLabels,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import outlookDemo from '../../src/demo.ts';
import outlookPlugin, { ACTION, classifyOutlook, partsOfOutlook } from '../../src/index.ts';
import { TOOL } from '../../src/identity.ts';

const resources = demoResources(outlookPlugin, outlookDemo);
const ROOT = '9b0f1c2e-4d5a-4f6b-8c7d-1e2f3a4b5c6d';
const MAILBOX = 'ines~brightwell.example';
const CALENDAR = 'AAMkBrIgHtWeLlCaL';
const PLUGIN_DIR = new URL('../../', import.meta.url);
// Under the mailbox or a calendar, neither the root: the ref is `<parent>:<address>`.
const person = (type: string, action: string, address: string) => ({
  type,
  resource: `${type === 'attendee' ? CALENDAR : MAILBOX}:${address}`,
  action,
  fields: { domain: address.slice(address.indexOf('@') + 1) },
});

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

  it('keeps its porting table: a zone right on the mailbox drops, but the unknown sender', () => {
    const table = assertPortingTable(PLUGIN_DIR, outlookPlugin);
    expect(table.formerIds['outlook.read-from-zone-unknown']).toBe(ACTION.readAnySender);
    for (const id of ['send-to-zone-allowlist', 'invite-internal', 'read-from-zone-automated']) {
      expect(table.formerIds[`outlook.${id}`], id).toBe('tombe');
    }
  });

  it('turns the zoning lists into the labels Internal, Allowlist and Self, one action each', () => {
    const zones = assertZoneLabels(PLUGIN_DIR, outlookPlugin);
    const of = (type: string, label: string) =>
      zones.labels.filter((z) => z.type === type && z.label === label).map((z) => z.action);
    expect(of('correspondent', 'internal')).toEqual([
      ACTION.readFrom,
      ACTION.draftTo,
      ACTION.sendTo,
    ]);
    expect(of('correspondent', 'allowlist')).toHaveLength(6);
    expect(of('correspondent', 'self')).toEqual([ACTION.draftTo, ACTION.sendTo]);
    expect(of('attendee', 'internal')).toEqual([ACTION.invite]);
    // The external zones have no label: their people stay Unsorted.
    expect(zones.labels.flatMap((z) => z.formerIds)).not.toContain('outlook.send-to-zone-external');
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(outlookPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(outlookPlugin)).not.toThrow();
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
