/**
 * The demo data and use cases of the `gmail` plugin (SDK 6, `definePluginDemo`): what the test
 * kit replays to size the default limits (risk model §4.6). Invented: Hugo, founder of a small
 * consultancy, whose account marks one Gmail label sensitive; no real person or company.
 *
 * A busy day is one assistant agent on one mailbox: the inbox triaged a few times, clients
 * followed up with drafts Hugo reviews, quotes he prepared sent, colleagues answered, a summary
 * mailed to himself, a payroll question answered, a client label set up now and then.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { MAILBOX_TYPE, TOOL } from './identity.ts';

const MAILBOX = 'hugo@tidemark.example';
const CLIENT = 'lea@north-harbour.example';
const COLLEAGUE = 'sam@tidemark.example';
const THREAD = '18d4c2a1b0e9f8a7';
const MESSAGE = '18d4c2a1b0e9f8a8';

export const gmailDemo = definePluginDemo({
  resources: [
    { type: MAILBOX_TYPE, ref: MAILBOX, name: MAILBOX, metadata: { account_email: MAILBOX } },
  ],
  // The account's settings every call of the use cases runs with.
  account: { fields: {}, settings: { sensitive_labels: 'Payroll' } },
  useCases: [
    {
      id: 'triage-the-inbox',
      title: 'Go through the unread mail, open what matters and label it',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.searchThreads, args: { q: 'is:unread -label:Payroll' } },
        { tool: TOOL.getThread, args: { id: THREAD } },
        { tool: TOOL.getThread, args: { id: '18d4c2a1b0e9f8b1' } },
        { tool: TOOL.getThread, args: { id: '18d4c2a1b0e9f8b2' } },
        { tool: TOOL.labelThread, args: { thread_id: THREAD, label: 'STARRED' } },
        { tool: TOOL.labelThread, args: { thread_id: '18d4c2a1b0e9f8b1', label: 'IMPORTANT' } },
      ],
    },
    {
      id: 'follow-up-with-a-client',
      title: "Read a client's last mail and draft the follow-up for Hugo to review",
      runsPerBusyDay: 8,
      calls: [
        { tool: TOOL.searchThreads, args: { q: `from:${CLIENT} -label:Payroll` } },
        { tool: TOOL.getThread, args: { id: THREAD } },
        {
          tool: TOOL.createDraft,
          args: { to: [CLIENT], subject: 'Re: next steps', body: 'Hello Léa,' },
        },
      ],
    },
    {
      id: 'send-a-prepared-quote',
      title: 'Send a quote Hugo left in his drafts',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listDrafts, args: {} },
        { tool: TOOL.sendDraft, args: { id: MESSAGE, to: [CLIENT] } },
      ],
    },
    {
      id: 'answer-a-colleague',
      title: "Read a colleague's question and answer it",
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.searchThreads, args: { q: `from:${COLLEAGUE} -label:Payroll` } },
        {
          tool: TOOL.sendMessage,
          args: { to: [COLLEAGUE], subject: 'Re: the North Harbour file', body: 'Sam,' },
        },
      ],
    },
    {
      id: 'mail-the-day-summary',
      title: 'Mail Hugo the summary of the day',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.sendMessage,
          args: { to: [MAILBOX], subject: 'Today', body: 'Done today:' },
        },
      ],
    },
    {
      id: 'answer-a-payroll-question',
      title: 'Find the payslip a colleague asks about',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.searchThreads, args: { q: `label:Payroll from:${COLLEAGUE}` } }],
    },
    {
      id: 'set-up-a-client-label',
      title: 'Create the label of a new client and file its first thread under it',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.createLabel, args: { name: 'Clients/North Harbour' } },
        { tool: TOOL.labelThread, args: { thread_id: THREAD, label: 'Clients/North Harbour' } },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default gmailDemo;
