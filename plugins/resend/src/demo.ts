/**
 * The demo data and use cases of the `resend` plugin (SDK 6, `definePluginDemo`): what the
 * test kit replays to size the default limits (risk model §4.6; the rule of the margin is in
 * the handbook). Invented: no real person, company or domain. Recipients are a named type
 * under the domain they are sent from (sorted by rules, never listed): the calls name them,
 * the demo lists none.
 */
import { ACCOUNT_ROOT_REF, definePluginDemo } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, SEGMENT_TYPE, SENDING_DOMAIN_TYPE, TOOL } from './identity.ts';

const MAIL = 'mail.northwind.example';
const NEWS = 'news.northwind.example';
const OLD = 'legacy.northwind.example';
const CUSTOMERS = 'seg_customers_eu';
const BETA = 'seg_newsletter_beta';
const FROM = `Northwind <notifications@${MAIL}>`;
const NEWS_FROM = `Northwind news <hello@${NEWS}>`;
const OPS = 'ops@northwind.example';
const SUPPORT = 'support@northwind.example';
const CUSTOMER = 'buyer@fabrikam.example';
const PARTNER = 'orders@contoso.example';
const BROADCAST = 'brd_spring_update';
const CONTACT = 'ct_4f2a';

export const resendDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT_ROOT_REF, name: 'Resend account' },
    { type: SENDING_DOMAIN_TYPE, ref: MAIL, name: MAIL, parent: ACCOUNT_ROOT_REF },
    { type: SENDING_DOMAIN_TYPE, ref: NEWS, name: NEWS, parent: ACCOUNT_ROOT_REF },
    { type: SENDING_DOMAIN_TYPE, ref: OLD, name: OLD, parent: ACCOUNT_ROOT_REF },
    { type: SEGMENT_TYPE, ref: CUSTOMERS, name: 'customers-eu', parent: ACCOUNT_ROOT_REF },
    { type: SEGMENT_TYPE, ref: BETA, name: 'newsletter-beta', parent: ACCOUNT_ROOT_REF },
  ],
  useCases: [
    {
      id: 'check-a-delivery',
      title: 'Check that an email went out, and the DNS of the domain it left from',
      runsPerBusyDay: 20,
      calls: [
        { tool: TOOL.getEmail, args: { id: 'em_7c41' } },
        { tool: TOOL.getDomain, args: { domain: MAIL } },
      ],
    },
    {
      id: 'alert-the-team',
      title: 'Send an operations alert to the team',
      runsPerBusyDay: 15,
      calls: [
        {
          tool: TOOL.sendEmail,
          args: { from: FROM, to: [OPS], subject: 'Payment provider degraded', text: 'Details…' },
        },
      ],
    },
    {
      id: 'answer-a-customer',
      title: 'Send a customer the answer to their request, support in copy',
      runsPerBusyDay: 30,
      calls: [
        {
          tool: TOOL.sendEmail,
          args: {
            from: FROM,
            to: [CUSTOMER],
            cc: [SUPPORT],
            subject: 'Your order 5520',
            text: 'It ships today.',
          },
        },
      ],
    },
    {
      id: 'send-a-digest',
      title: 'Send the weekly digest to the people who follow an order',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.sendBatchEmails,
          args: {
            emails: [
              { from: FROM, to: [CUSTOMER], subject: 'Your week', text: '…' },
              { from: FROM, to: [PARTNER], subject: 'Your week', text: '…' },
              { from: FROM, to: [OPS], subject: 'Your week', text: '…' },
            ],
          },
        },
      ],
    },
    {
      id: 'look-around',
      title: 'See the domains, segments and broadcasts the mission holds',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listDomains, args: {} },
        { tool: TOOL.listSegments, args: {} },
        { tool: TOOL.listBroadcasts, args: {} },
      ],
    },
    {
      id: 'grow-a-segment',
      title: 'Add a new subscriber to a segment and check who is in it',
      runsPerBusyDay: 8,
      calls: [
        {
          tool: TOOL.createContact,
          args: { email: 'new.reader@fabrikam.example', segment_id: BETA },
        },
        { tool: TOOL.addContactToSegment, args: { segment_id: CUSTOMERS, id: CONTACT } },
        { tool: TOOL.listContacts, args: { segment_id: BETA } },
      ],
    },
    {
      id: 'tidy-contacts',
      title: 'Read a contact, unsubscribe them, take them out of a segment or delete them',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.getContact, args: { id: CONTACT } },
        { tool: TOOL.updateContact, args: { id: CONTACT, unsubscribed: true } },
        { tool: TOOL.removeContactFromSegment, args: { segment_id: BETA, id: CONTACT } },
        { tool: TOOL.deleteContact, args: { id: 'ct_9b10' } },
      ],
    },
    {
      id: 'prepare-a-broadcast',
      title: 'Draft a broadcast for a segment, rework it, read it back',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.getSegment, args: { segment_id: CUSTOMERS } },
        {
          tool: TOOL.createBroadcast,
          args: { segment_id: CUSTOMERS, from: NEWS_FROM, subject: 'Spring update' },
        },
        {
          tool: TOOL.updateBroadcast,
          args: {
            segment_id: CUSTOMERS,
            id: BROADCAST,
            from: NEWS_FROM,
            subject: 'Spring update: new stores',
          },
        },
        { tool: TOOL.getBroadcast, args: { segment_id: CUSTOMERS, id: BROADCAST } },
      ],
    },
    {
      id: 'send-the-broadcast',
      title: 'Send the approved broadcast to its segment, from its sending domain',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.sendBroadcast,
          args: { segment_id: CUSTOMERS, id: BROADCAST, sender_domain: NEWS },
        },
      ],
    },
    {
      id: 'drop-a-draft',
      title: 'Delete a broadcast draft nobody will send',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.deleteBroadcast, args: { segment_id: BETA, id: 'brd_old_draft' } }],
    },
    {
      id: 'add-a-sending-domain',
      title: 'Add a sending domain, check its DNS until verified, set its tracking',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.createDomain, args: { name: 'billing.northwind.example' } },
        { tool: TOOL.verifyDomain, args: { domain: OLD } },
        { tool: TOOL.verifyDomain, args: { domain: OLD } },
        { tool: TOOL.updateDomain, args: { domain: MAIL, tls: 'enforced' } },
      ],
    },
    {
      id: 'retire-the-old',
      title: 'Remove a domain no longer used, and replace a segment by a new one',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.deleteDomain, args: { domain: OLD } },
        { tool: TOOL.createSegment, args: { name: 'newsletter-2027' } },
        { tool: TOOL.deleteSegment, args: { segment_id: BETA } },
      ],
    },
  ],
});

export default resendDemo;
