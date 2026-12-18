/**
 * The demo data and use cases of the `brevo` plugin (SDK 6, `definePluginDemo`; risk model
 * §4.6). The test kit replays each use case on the demo data and counts the calls of a busy
 * day per action; the default limits of `actions.yaml` are sized from them
 * (docs/handbook/services/brevo.md, "Use cases and default limits"). Every name is invented.
 */
import { ACCOUNT_ROOT_REF, definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { ACCOUNT_TYPE, LIST_TYPE, SENDING_DOMAIN_TYPE } from './resource-types.ts';

const MAIL = 'mail.lumen.example';
const STAGING = 'staging.lumen.example';
const NEWSLETTER = '21';
const CUSTOMERS = '22';

const sender = { email: 'hello@mail.lumen.example', name: 'Lumen' };
const body = { subject: 'Your order', htmlContent: '<p>Thank you for your order.</p>' };
const zones = (internal: string[], domains: string[], addresses: string[]) => ({
  kind: 'domain',
  internal_domains: internal,
  allowlist_domains: domains,
  allowlist_addresses: addresses,
});

export const brevoDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT_ROOT_REF, name: 'Brevo account' },
    {
      type: SENDING_DOMAIN_TYPE,
      ref: MAIL,
      name: MAIL,
      parent: ACCOUNT_ROOT_REF,
      metadata: zones(['lumen.example'], ['studio-partner.example'], ['ines@clients.example']),
    },
    {
      type: SENDING_DOMAIN_TYPE,
      ref: STAGING,
      name: STAGING,
      parent: ACCOUNT_ROOT_REF,
      metadata: zones(['lumen.example'], [], []),
    },
    {
      type: LIST_TYPE,
      ref: NEWSLETTER,
      name: 'Newsletter',
      parent: ACCOUNT_ROOT_REF,
      metadata: { kind: 'list' },
    },
    {
      type: LIST_TYPE,
      ref: CUSTOMERS,
      name: 'Customers',
      parent: ACCOUNT_ROOT_REF,
      metadata: { kind: 'list' },
    },
  ],
  useCases: [
    {
      id: 'answer-a-customer',
      title: 'Send one customer a transactional email (a receipt, a reply to a ticket)',
      runsPerBusyDay: 30,
      calls: [
        {
          tool: TOOL.sendEmail,
          args: { sender, to: [{ email: 'ines@clients.example' }], ...body },
        },
      ],
    },
    {
      id: 'tell-the-team',
      title: 'Send the team an internal notice, with a partner in copy',
      runsPerBusyDay: 6,
      calls: [
        {
          tool: TOOL.sendEmail,
          args: {
            sender,
            to: [{ email: 'ops@lumen.example' }, { email: 'sales@lumen.example' }],
            cc: [{ email: 'anna@studio-partner.example' }],
            ...body,
          },
        },
      ],
    },
    {
      id: 'check-a-delivery',
      title: 'Read the delivery events of a mail a customer did not receive',
      runsPerBusyDay: 8,
      calls: [
        { tool: TOOL.getEmailEvents, args: { days: 2 } },
        { tool: TOOL.getEmailEvents, args: { days: 7 } },
      ],
    },
    {
      id: 'send-the-weekly-digest',
      title: 'Send a batch of personalised digests to a handful of customers',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.sendBatchEmail,
          args: {
            sender,
            ...body,
            versions: [
              { to: [{ email: 'ines@clients.example' }] },
              { to: [{ email: 'omar@clients.example' }] },
              { to: [{ email: 'lea@clients.example' }] },
            ],
          },
        },
      ],
    },
    {
      id: 'sign-up-a-contact',
      title: 'Add a new contact and put them on the newsletter, or take one off',
      runsPerBusyDay: 10,
      calls: [
        { tool: TOOL.listLists, args: {} },
        { tool: TOOL.createContact, args: { email: 'new@clients.example', list_ids: [21] } },
        { tool: TOOL.addContactsToList, args: { list_id: 22, emails: ['new@clients.example'] } },
        {
          tool: TOOL.removeContactsFromList,
          args: { list_id: 21, emails: ['left@clients.example'] },
        },
        { tool: TOOL.getListContacts, args: { list_id: 21 } },
      ],
    },
    {
      id: 'prepare-and-send-a-campaign',
      title: 'Draft the monthly newsletter, check it, and send it to its list',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listCampaigns, args: { status: 'draft' } },
        {
          tool: TOOL.createCampaign,
          args: {
            list_id: 21,
            name: 'December',
            sender,
            subject: 'December at Lumen',
            htmlContent: '<p>All the news of the month</p>',
          },
        },
        { tool: TOOL.getCampaign, args: { list_id: 21, campaign_id: 31 } },
        {
          tool: TOOL.sendCampaign,
          args: { list_id: 21, campaign_id: 31, sender_domain: MAIL },
        },
      ],
    },
    {
      id: 'review-past-campaigns',
      title: 'Read how the last campaigns did',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listCampaigns, args: { status: 'sent' } },
        { tool: TOOL.getCampaign, args: { list_id: 21, campaign_id: 30 } },
        { tool: TOOL.getCampaign, args: { list_id: 22, campaign_id: 29 } },
      ],
    },
    {
      id: 'fix-a-template',
      title: 'Read a transactional template, fix its wording, or create a new one',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listTemplates, args: { templateStatus: true } },
        { tool: TOOL.getTemplate, args: { domain: MAIL, template_id: 4 } },
        {
          tool: TOOL.updateTemplate,
          args: { domain: MAIL, template_id: 4, subject: 'Your Lumen order' },
        },
        {
          tool: TOOL.createTemplate,
          args: {
            sender,
            templateName: 'Gift card',
            subject: 'Your gift card',
            htmlContent: '<p>Here is your card {{params.CODE}}</p>',
            isActive: true,
          },
        },
      ],
    },
    {
      id: 'check-the-setup',
      title: 'Read the sending domains of the mission and whom each trusts',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.listDomains, args: {} },
        { tool: TOOL.describeZones, args: {} },
      ],
    },
    {
      id: 'test-from-staging',
      title: 'Send a test email from the staging domain to the team',
      runsPerBusyDay: 5,
      calls: [
        {
          tool: TOOL.sendEmail,
          args: {
            sender: { email: 'qa@staging.lumen.example' },
            to: [{ email: 'qa@lumen.example' }],
            ...body,
          },
        },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default brevoDemo;
