/**
 * Representative calls of every tool (`ServicePlugin.examples`) : what the
 * plugin's tests run through the kit and the site classifies to show worked
 * calls. At least one per tool, none landing on the fallback.
 */
import { ACCOUNT_ROOT_REF, samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';

/** The account's root, as discovery lists it first (SDK 6). */
export const EXAMPLE_ACCOUNT: Resource = {
  service: SERVICE_ID,
  ref: ACCOUNT_ROOT_REF,
  type: 'account',
  displayName: 'Brevo account',
};

/** A production sending domain whose owner filled the zone lists. */
export const EXAMPLE_DOMAIN: Resource = {
  service: SERVICE_ID,
  ref: 'mail.acme.com',
  env: 'prod',
  type: 'sending-domain',
  parent: ACCOUNT_ROOT_REF,
  level: 'domain',
  displayName: 'mail.acme.com',
  metadata: {
    kind: 'domain',
    internal_domains: ['acme.com'],
    allowlist_domains: ['partner.example'],
    allowlist_addresses: ['ceo@client.example'],
  },
};

/** A staging sending domain : the only kind an external send may leave from. */
export const EXAMPLE_STAGING_DOMAIN: Resource = {
  service: SERVICE_ID,
  ref: 'staging.acme.com',
  env: 'staging',
  type: 'sending-domain',
  parent: ACCOUNT_ROOT_REF,
  level: 'domain',
  displayName: 'staging.acme.com',
  metadata: {
    kind: 'domain',
    internal_domains: ['acme.com'],
    allowlist_domains: [],
    allowlist_addresses: [],
  },
};

export const EXAMPLE_LIST: Resource = {
  service: SERVICE_ID,
  ref: '12',
  env: 'prod',
  type: 'list',
  parent: ACCOUNT_ROOT_REF,
  level: 'list',
  displayName: 'Newsletter',
  metadata: { kind: 'list' },
};

const sender = { email: 'news@mail.acme.com', name: 'Acme' };
const body = { subject: 'Hello', htmlContent: '<p>Hello</p>' };

export const brevoExamples: ToolSamples = samplesOn(
  [EXAMPLE_ACCOUNT, EXAMPLE_DOMAIN, EXAMPLE_LIST],
  {
    [TOOL.listDomains]: [{ args: {} }],
    [TOOL.describeZones]: [{ args: {} }],
    [TOOL.sendEmail]: [
      { args: { sender, to: [{ email: 'bob@acme.com' }], ...body } },
      { args: { sender, to: [{ email: 'ann@partner.example' }], ...body } },
      {
        args: {
          sender: { email: 'qa@staging.acme.com' },
          to: [{ email: 'x@anyone.example' }],
          ...body,
        },
        resources: [EXAMPLE_ACCOUNT, EXAMPLE_STAGING_DOMAIN],
      },
      // A sender off the mission's domains is refused.
      {
        args: { sender: { email: 'a@other.example' }, to: [{ email: 'bob@acme.com' }], ...body },
        expectDenied: true,
      },
    ],
    [TOOL.sendBatchEmail]: [
      {
        args: {
          sender,
          ...body,
          versions: [{ to: [{ email: 'bob@acme.com' }] }, { to: [{ email: 'eve@acme.com' }] }],
        },
      },
    ],
    [TOOL.getEmailEvents]: [{ args: { days: 7 } }],
    [TOOL.listLists]: [{ args: {} }],
    [TOOL.getListContacts]: [
      { args: { list_id: 12 } },
      { args: { list_id: 99 }, expectDenied: true },
    ],
    [TOOL.createContact]: [
      { args: { email: 'new@client.example', list_ids: [12] } },
      { args: { email: 'solo@client.example' } },
    ],
    [TOOL.addContactsToList]: [{ args: { list_id: 12, emails: ['new@client.example'] } }],
    [TOOL.removeContactsFromList]: [{ args: { list_id: 12, emails: ['old@client.example'] } }],
    [TOOL.listCampaigns]: [{ args: { status: 'draft' } }],
    [TOOL.getCampaign]: [{ args: { list_id: 12, campaign_id: '7' } }],
    [TOOL.createCampaign]: [
      {
        args: {
          list_id: 12,
          name: 'December',
          sender,
          subject: 'News',
          htmlContent: '<p>All the news</p>',
        },
      },
    ],
    [TOOL.sendCampaign]: [
      { args: { list_id: '12', campaign_id: '7', sender_domain: 'mail.acme.com' } },
      // The domain the campaign goes out from must be a sending domain of the mission.
      {
        args: { list_id: '12', campaign_id: '7', sender_domain: 'other.example' },
        expectDenied: true,
      },
    ],
    [TOOL.listTemplates]: [{ args: { templateStatus: true } }],
    [TOOL.getTemplate]: [
      { args: { domain: 'mail.acme.com', template_id: 3 } },
      { args: { domain: 'other.example', template_id: 3 }, expectDenied: true },
    ],
    [TOOL.createTemplate]: [
      {
        args: {
          sender,
          templateName: 'Gift voucher',
          subject: 'Your gift voucher',
          htmlContent: '<p>Here is your voucher {{params.CODE}}</p>',
          isActive: true,
        },
      },
    ],
    [TOOL.updateTemplate]: [
      { args: { domain: 'mail.acme.com', template_id: 3, subject: 'Your voucher' } },
      { args: { domain: 'mail.acme.com', template_id: 3 }, expectDenied: true },
    ],
  },
);
