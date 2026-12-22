/**
 * Representative calls of every tool of the `outlook` service
 * (`ServicePlugin.examples`): the samples the plugin's tests run through the
 * kit (catalog coverage, data model, identifier proof) and the site classifies
 * when it builds (ADR plugin-contract-and-credential-spec, amendment
 * 2026-11-05). One realistic call per tool, on a Microsoft 365 mailbox whose
 * zoning lists are filled, and the refused ones. Ids follow the shapes of
 * Graph's documentation.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, CALENDAR_TYPE, MAILBOX_TYPE, SERVICE_ID, TOOL } from './identity.ts';

export const ACCOUNT = 'alice@contoso.example';
export const MAILBOX = 'alice~contoso.example';
/** Graph ids of the documentation's shape, without `+` or `=` so the slice carries them. */
export const MESSAGE = 'AAMkAGI2TG93AAA';
export const ATTACHMENT = 'AAMkAGI2TG93AAABEgAQAAtt';
export const DRAFT = 'AAMkADJmYWJjZjYtZTA0MS00YzUz';
export const FOLDER = 'AQMkADYAAAIBDAAAAA';
export const CALENDAR = 'AAMkAGI2TGuLAAA';
export const EVENT = 'AAMkAGIAAAoZDOFAAA';

/** The id of the account's default calendar (`EXAMPLE_DEFAULT_CALENDAR`). */
export const DEFAULT_CALENDAR_ID = 'AAMkAGI2TGuDEF';

/** The root (SDK 6): the Microsoft account, ref the id Graph gives the user. */
export const ACCOUNT_ID = '48d31887-5fad-4d73-a9f5-3c356e68a038';
export const EXAMPLE_ACCOUNT: Resource = {
  service: SERVICE_ID,
  ref: ACCOUNT_ID,
  displayName: ACCOUNT,
  type: ACCOUNT_TYPE,
  // What a call resolves from the root (discovery): the one mailbox, the default calendar.
  metadata: { account_email: ACCOUNT, default_calendar: DEFAULT_CALENDAR_ID },
};

/** The mailbox the samples run on: internal domain, allowlisted domain and address. */
export const EXAMPLE_MAILBOX: Resource = {
  service: SERVICE_ID,
  ref: MAILBOX,
  displayName: `Alice <${ACCOUNT}>`,
  level: 'mailbox',
  type: MAILBOX_TYPE,
  parent: ACCOUNT_ID,
  metadata: {
    account_email: ACCOUNT,
    internal_domains: ['contoso.example'],
    allowlist_domains: ['partner.example'],
    allowlist_addresses: ['carol@customer.example'],
  },
};

/** The account's default calendar, as discovery lists it: the account's address and domains. */
export const EXAMPLE_DEFAULT_CALENDAR: Resource = {
  service: SERVICE_ID,
  ref: DEFAULT_CALENDAR_ID,
  displayName: 'Calendar',
  level: 'calendar',
  type: CALENDAR_TYPE,
  parent: ACCOUNT_ID,
  metadata: { account_email: ACCOUNT, internal_domains: ['contoso.example'], default: true },
};
/** A second calendar of the account. */
export const EXAMPLE_CALENDAR: Resource = {
  service: SERVICE_ID,
  ref: CALENDAR,
  displayName: 'Team',
  level: 'calendar',
  type: CALENDAR_TYPE,
  parent: ACCOUNT_ID,
  metadata: { account_email: ACCOUNT, internal_domains: ['contoso.example'], default: false },
};

/** The mission the samples run on: the mailbox and two calendars, each its own resource. */
export const EXAMPLE_MISSION: readonly Resource[] = [
  EXAMPLE_ACCOUNT,
  EXAMPLE_MAILBOX,
  EXAMPLE_DEFAULT_CALENDAR,
  EXAMPLE_CALENDAR,
];

const at = { start: '2026-11-05T10:00:00Z', end: '2026-11-05T11:00:00Z' };
const range = { start: '2026-11-05T08:00:00Z', end: '2026-11-05T18:00:00Z' };

export const outlookExamples: ToolSamples = samplesOn(EXAMPLE_MISSION, {
  [TOOL.describeZones]: [{ args: {} }],
  [TOOL.listFolders]: [
    { args: {} },
    { args: { parent: FOLDER } },
    // A mailbox no resource of the account carries: refused as one outside the mission.
    { args: { mailbox: 'mallory@elsewhere.example' }, expectDenied: true },
  ],
  [TOOL.searchMessages]: [
    { args: { query: 'from:bob@contoso.example is:unread' } },
    { args: { query: 'from:noreply@contoso.example' } },
    { args: { query: 'from:carol@customer.example invoice', folder: 'inbox', top: 5 } },
    { args: { query: 'budget', folder: 'drafts' } },
    { args: { query: 'from:a@x.example OR from:b@x.example' }, expectDenied: true },
  ],
  [TOOL.getMessage]: [{ args: { message_id: MESSAGE } }],
  [TOOL.listAttachments]: [{ args: { message_id: MESSAGE } }],
  [TOOL.getAttachment]: [{ args: { message_id: MESSAGE, attachment_id: ATTACHMENT } }],
  [TOOL.listDrafts]: [{ args: { top: 10 } }],
  [TOOL.createDraft]: [
    { args: { subject: 'Note', body: 'for me' } },
    { args: { to: ['bob@contoso.example'], subject: 'Plan', body: 'draft' } },
    { args: { to: ['dan@partner.example'], subject: 'Offer', body: 'draft' } },
    // A recipient no rule sorts (5.x refused it here) splits like any other: it is Unsorted,
    // and the gateway refuses it on the label (outlook-draft-to-unsorted.test.ts, gateway).
  ],
  [TOOL.createReplyDraft]: [
    { args: { message_id: MESSAGE, body: 'Thanks', to: ['bob@contoso.example'] } },
    { args: { message_id: MESSAGE, body: 'Note', to: [ACCOUNT] } },
    { args: { message_id: MESSAGE, body: 'Thanks', to: ['dan@partner.example'] } },
  ],
  [TOOL.sendMessage]: [
    { args: { to: [ACCOUNT], subject: 'Report', body: 'done' } },
    { args: { to: ['bob@contoso.example'], subject: 'Report', body: 'done' } },
    { args: { to: ['carol@customer.example'], subject: 'Report', body: 'done' } },
    { args: { to: ['eve@elsewhere.example'], subject: 'Report', body: 'done' } },
  ],
  [TOOL.sendDraft]: [
    { args: { draft_id: DRAFT, to: ['bob@contoso.example'] } },
    { args: { draft_id: DRAFT, to: [ACCOUNT] } },
    { args: { draft_id: DRAFT, to: ['carol@customer.example'] } },
    { args: { draft_id: DRAFT, to: ['eve@elsewhere.example'] } },
  ],
  [TOOL.moveMessage]: [
    { args: { message_id: MESSAGE, folder: 'archive' } },
    { args: { message_id: MESSAGE, folder: FOLDER } },
    { args: { message_id: MESSAGE, folder: 'deleteditems' }, expectDenied: true },
  ],
  [TOOL.updateMessage]: [{ args: { message_id: MESSAGE, is_read: true, flag: 'flagged' } }],
  [TOOL.createFolder]: [
    { args: { name: 'Clients 2026' } },
    { args: { name: 'Q4', parent: FOLDER } },
  ],
  [TOOL.listCalendars]: [
    { args: {} },
    { args: {}, resources: [EXAMPLE_ACCOUNT, EXAMPLE_CALENDAR] },
  ],
  [TOOL.listEvents]: [
    { args: { calendar: 'default', ...range } },
    { args: { calendar: CALENDAR, ...range, top: 10 } },
    // No calendar named: never the default one by default.
    { args: { ...range }, expectDenied: true },
    // The default calendar not among the resources: refused, without saying which it is.
    {
      args: { calendar: 'default', ...range },
      resources: [EXAMPLE_ACCOUNT, EXAMPLE_MAILBOX],
      expectDenied: true,
    },
  ],
  [TOOL.searchEvents]: [
    { args: { calendar: 'default', text: 'review' } },
    { args: { calendar: CALENDAR, text: 'review', ...range } },
  ],
  [TOOL.getEvent]: [{ args: { calendar: 'default', event_id: EVENT } }],
  [TOOL.suggestTime]: [
    { args: { attendees: ['bob@contoso.example'], ...range } },
    // Root alone: the account's address is read from the account, no resource needed.
    { args: { attendees: ['bob@contoso.example'], ...range }, resources: [EXAMPLE_ACCOUNT] },
  ],
  [TOOL.createEvent]: [
    { args: { calendar: 'default', subject: 'Focus', ...at } },
    {
      args: {
        calendar: CALENDAR,
        subject: 'Sync',
        ...at,
        attendees: ['bob@contoso.example', 'carol@customer.example'],
      },
    },
  ],
  [TOOL.updateEvent]: [
    { args: { calendar: 'default', event_id: EVENT, subject: 'Sync (moved)', ...at } },
    { args: { calendar: 'default', event_id: EVENT, added_attendees: ['bob@contoso.example'] } },
    {
      args: { calendar: CALENDAR, event_id: EVENT, added_attendees: ['carol@customer.example'] },
    },
  ],
  [TOOL.deleteEvent]: [{ args: { calendar: 'default', event_id: EVENT } }],
  [TOOL.respondToEvent]: [{ args: { calendar: 'default', event_id: EVENT, response: 'accept' } }],
});
