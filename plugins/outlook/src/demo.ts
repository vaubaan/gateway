/**
 * The demo data and use cases of the `outlook` plugin (SDK 6, `definePluginDemo`): what the test
 * kit replays to size the default limits (risk model §4.6). Invented: Inès, office manager of a
 * small accounting firm, one Microsoft 365 account; no real person or company.
 *
 * A busy day is one assistant agent on her mailbox and her calendar: the inbox triaged, clients
 * answered with drafts she reviews, mails she prepared sent, colleagues told, meetings planned,
 * checked, moved, answered and now and then cancelled, a new client filed. The senders,
 * recipients and guests are the correspondents and attendees the calls name (decision A); the
 * mailbox and the calendar carry what discovery writes on them (the account's address and its
 * internal domain).
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, CALENDAR_TYPE, MAILBOX_TYPE, TOOL } from './identity.ts';

const ACCOUNT_ID = '9b0f1c2e-4d5a-4f6b-8c7d-1e2f3a4b5c6d';
const ADDRESS = 'ines@brightwell.example';
const MAILBOX = 'ines~brightwell.example';
const CALENDAR = 'AAMkBrIgHtWeLlCaL';
const CLIENT = 'marc@ferrand-bakery.example';
const COLLEAGUE = 'tom@brightwell.example';
const MESSAGE = 'AAMkBrIgHtMsG001';
const ATTACHMENT = 'AAMkBrIgHtAtT001';
const DRAFT = 'AAMkBrIgHtDrAfT01';
const EVENT = 'AAMkBrIgHtEvT001';
// What discovery writes on the mailbox and, of it, on each calendar (`execute.ts`).
const ZONING = { account_email: ADDRESS, internal_domains: ['brightwell.example'] };
const morning = { start: '2026-12-21T08:00:00Z', end: '2026-12-21T18:00:00Z' };
const slot = { start: '2026-12-21T14:00:00Z', end: '2026-12-21T15:00:00Z' };

export const outlookDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT_ID, name: ADDRESS, metadata: { account_email: ADDRESS } },
    {
      type: MAILBOX_TYPE,
      ref: MAILBOX,
      name: `Inès <${ADDRESS}>`,
      parent: ACCOUNT_ID,
      metadata: { ...ZONING, allowlist_domains: [], allowlist_addresses: [] },
    },
    {
      type: CALENDAR_TYPE,
      ref: CALENDAR,
      name: 'Calendar',
      parent: ACCOUNT_ID,
      metadata: { ...ZONING, default: true },
    },
  ],
  useCases: [
    {
      id: 'triage-the-inbox',
      title: 'Go through the unread mail, open what matters, file and flag it',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.searchMessages, args: { query: 'is:unread', folder: 'inbox' } },
        { tool: TOOL.getMessage, args: { message_id: MESSAGE } },
        { tool: TOOL.getMessage, args: { message_id: 'AAMkBrIgHtMsG002' } },
        { tool: TOOL.getMessage, args: { message_id: 'AAMkBrIgHtMsG003' } },
        { tool: TOOL.moveMessage, args: { message_id: MESSAGE, folder: 'archive' } },
        { tool: TOOL.moveMessage, args: { message_id: 'AAMkBrIgHtMsG002', folder: 'archive' } },
        { tool: TOOL.updateMessage, args: { message_id: 'AAMkBrIgHtMsG003', flag: 'flagged' } },
      ],
    },
    {
      id: 'answer-a-client',
      title: "Read a client's mail and its attachment, then draft the reply for Inès",
      runsPerBusyDay: 8,
      calls: [
        { tool: TOOL.searchMessages, args: { query: `from:${CLIENT}` } },
        { tool: TOOL.getMessage, args: { message_id: MESSAGE } },
        { tool: TOOL.listAttachments, args: { message_id: MESSAGE } },
        { tool: TOOL.getAttachment, args: { message_id: MESSAGE, attachment_id: ATTACHMENT } },
        {
          tool: TOOL.createReplyDraft,
          args: { message_id: MESSAGE, body: 'Dear Marc,', to: [CLIENT] },
        },
      ],
    },
    {
      id: 'send-a-prepared-mail',
      title: 'Send a mail Inès left in her drafts',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listDrafts, args: { top: 10 } },
        { tool: TOOL.sendDraft, args: { draft_id: DRAFT, to: [CLIENT] } },
      ],
    },
    {
      id: 'tell-a-colleague',
      title: 'Mail a colleague what a client asked',
      runsPerBusyDay: 4,
      calls: [
        {
          tool: TOOL.sendMessage,
          args: { to: [COLLEAGUE], subject: 'Ferrand Bakery', body: 'Tom,' },
        },
      ],
    },
    {
      id: 'note-for-later',
      title: 'Leave Inès a draft of what to look at tomorrow',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.describeZones, args: {} },
        { tool: TOOL.createDraft, args: { subject: 'Tomorrow', body: 'To look at:' } },
      ],
    },
    {
      id: 'plan-a-meeting',
      title: 'Find a free slot and invite a colleague and the client',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.suggestTime, args: { attendees: [COLLEAGUE], ...morning } },
        {
          tool: TOOL.createEvent,
          args: {
            calendar: CALENDAR,
            subject: 'Ferrand Bakery — year end',
            ...slot,
            attendees: [COLLEAGUE, CLIENT],
          },
        },
      ],
    },
    {
      id: 'check-the-day',
      title: "Read the day's meetings and open the next one",
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.listEvents, args: { calendar: CALENDAR, ...morning } },
        { tool: TOOL.getEvent, args: { calendar: CALENDAR, event_id: EVENT } },
      ],
    },
    {
      id: 'answer-invitations',
      title: 'Find the invitations of the week and answer them',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.searchEvents, args: { calendar: CALENDAR, text: 'review' } },
        {
          tool: TOOL.respondToEvent,
          args: { calendar: CALENDAR, event_id: EVENT, response: 'accept' },
        },
      ],
    },
    {
      id: 'move-a-meeting',
      title: 'Move a meeting to a later slot',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.updateEvent,
          args: { calendar: CALENDAR, event_id: EVENT, subject: 'Year end (moved)', ...slot },
        },
      ],
    },
    {
      id: 'cancel-a-meeting',
      title: 'Cancel a meeting the client called off',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.deleteEvent, args: { calendar: CALENDAR, event_id: EVENT } }],
    },
    {
      id: 'file-a-new-client',
      title: "Create a new client's folder, look at the calendars, file the first mail",
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listFolders, args: {} },
        { tool: TOOL.createFolder, args: { name: 'Ferrand Bakery' } },
        { tool: TOOL.moveMessage, args: { message_id: MESSAGE, folder: 'AQMkBrIgHtFoLdEr' } },
        { tool: TOOL.listCalendars, args: {} },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default outlookDemo;
