/**
 * Representative calls of every tool of the `resend` service
 * (`ServicePlugin.examples`) : the samples the plugin's tests run through the
 * kit and the site classifies when it builds (ADR
 * plugin-contract-and-credential-spec, amendment 2026-11-05).
 *
 * The mission holds the account (the SDK 6 root), a prod and a staging sending
 * domain, each with its recipient zones, and a prod and a staging segment :
 * sends reach the internal, allowlisted and outside zones.
 */
import { ACCOUNT_ROOT_REF, samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import {
  ACCOUNT_DISPLAY_NAME,
  ACCOUNT_TYPE,
  SEGMENT_TYPE,
  SENDING_DOMAIN_TYPE,
  SERVICE_ID,
  TOOL,
} from './identity.ts';

/** The root, as discovery lists it (SDK 6). */
export const EXAMPLE_ACCOUNT: Resource = {
  service: SERVICE_ID,
  ref: ACCOUNT_ROOT_REF,
  type: ACCOUNT_TYPE,
  displayName: ACCOUNT_DISPLAY_NAME,
};

export const EXAMPLE_PROD_DOMAIN: Resource = {
  service: SERVICE_ID,
  ref: 'notifications.acme.com',
  env: 'prod',
  level: 'domain',
  type: SENDING_DOMAIN_TYPE,
  parent: ACCOUNT_ROOT_REF,
  displayName: 'notifications.acme.com',
  metadata: {
    kind: 'domain',
    domain_id: 'dom_prod',
    status: 'verified',
    internal_domains: ['acme.com', 'acme.io'],
    allowlist_domains: ['partner.com'],
    allowlist_addresses: ['Support@Vendor.com'],
  },
};
export const EXAMPLE_STAGING_DOMAIN: Resource = {
  service: SERVICE_ID,
  ref: 'staging.acme.dev',
  env: 'staging',
  level: 'domain',
  type: SENDING_DOMAIN_TYPE,
  parent: ACCOUNT_ROOT_REF,
  displayName: 'staging.acme.dev',
  metadata: {
    kind: 'domain',
    domain_id: 'dom_stg',
    internal_domains: ['acme.com'],
    allowlist_domains: [],
    allowlist_addresses: [],
  },
};
export const EXAMPLE_NEWSLETTER: Resource = {
  service: SERVICE_ID,
  ref: 'seg_news',
  env: 'prod',
  level: 'segment',
  type: SEGMENT_TYPE,
  parent: ACCOUNT_ROOT_REF,
  displayName: 'Newsletter',
  metadata: { kind: 'segment', segment_id: 'seg_news' },
};
export const EXAMPLE_TEST_SEGMENT: Resource = {
  service: SERVICE_ID,
  ref: 'seg_test',
  env: 'staging',
  level: 'segment',
  type: SEGMENT_TYPE,
  parent: ACCOUNT_ROOT_REF,
  displayName: 'QA list',
  metadata: { kind: 'segment', segment_id: 'seg_test' },
};

/** The mission every sample runs on. */
export const EXAMPLE_MISSION: readonly Resource[] = [
  EXAMPLE_ACCOUNT,
  EXAMPLE_PROD_DOMAIN,
  EXAMPLE_STAGING_DOMAIN,
  EXAMPLE_NEWSLETTER,
  EXAMPLE_TEST_SEGMENT,
];

const FROM = 'Acme <noreply@notifications.acme.com>';
const seg = { segment_id: 'seg_news' };

export const resendExamples: ToolSamples = samplesOn(EXAMPLE_MISSION, {
  [TOOL.getEmail]: [{ args: { id: 'em_1' } }],
  [TOOL.listDomains]: [{ args: {} }],
  [TOOL.getDomain]: [{ args: { domain: 'notifications.acme.com' } }],
  [TOOL.listSegments]: [{ args: {} }],
  [TOOL.getSegment]: [{ args: seg }],
  [TOOL.listContacts]: [{ args: {} }, { args: seg }],
  [TOOL.getContact]: [{ args: { id: 'ct_1' } }, { args: { id: 'bob@example.com' } }],
  [TOOL.listBroadcasts]: [{ args: {} }],
  [TOOL.getBroadcast]: [{ args: { ...seg, id: 'brd_1' } }],
  [TOOL.sendEmail]: [
    { args: { from: FROM, to: ['alice@acme.com'], subject: 'hi' } },
    { args: { from: FROM, to: 'bob@partner.com', subject: 'hi' } },
    { args: { from: 'x@staging.acme.dev', to: ['who@evil.com'], subject: 'hi' } },
    {
      args: {
        from: FROM,
        to: ['alice@acme.com'],
        cc: ['bob@acme.io'],
        bcc: 'carol@acme.com',
        subject: 'hi',
        html: '<p>hi</p>',
        text: 'hi',
        reply_to: ['help@acme.com'],
        headers: { 'X-Entity-Ref-ID': 'ref-1' },
        tags: [{ name: 'kind', value: 'welcome' }],
      },
    },
    {
      args: { from: FROM, to: ['alice@acme.com'], subject: 'hi', attachments: [{}] },
      expectDenied: true,
    },
    {
      args: { from: FROM, to: ['alice@acme.com'], subject: 'hi', headers: { Bcc: 'x@e.io' } },
      expectDenied: true,
    },
    // A domain the account does not hold: an unknown value, said with unknownResource.
    {
      args: { from: 'x@unknown-domain.example', to: ['alice@acme.com'], subject: 'hi' },
      expectDenied: true,
    },
  ],
  [TOOL.sendBatchEmails]: [
    { args: { emails: [{ from: FROM, to: ['alice@acme.com'], subject: 'hi' }] } },
    {
      args: {
        emails: [
          { from: FROM, to: ['bob@partner.com'], subject: 'hi' },
          { from: 'x@staging.acme.dev', to: ['who@evil.com'], subject: 'hi' },
        ],
      },
    },
    {
      args: {
        emails: [
          { from: FROM, to: ['bob@partner.com'], subject: 'hi' },
          { from: 'x@unknown-domain.example', to: ['bob@partner.com'], subject: 'hi' },
        ],
      },
      expectDenied: true,
    },
  ],
  [TOOL.createDomain]: [{ args: { name: 'mail.acme.com' } }],
  [TOOL.updateDomain]: [{ args: { domain: 'notifications.acme.com', tls: 'enforced' } }],
  [TOOL.deleteDomain]: [
    { args: { domain: 'staging.acme.dev' } },
    { args: { domain: 'unknown-domain.example' }, expectDenied: true },
  ],
  [TOOL.verifyDomain]: [{ args: { domain: 'staging.acme.dev' } }],
  [TOOL.createSegment]: [{ args: { name: 'Beta' } }],
  [TOOL.deleteSegment]: [
    { args: { segment_id: 'seg_test' } },
    { args: { segment_id: 'seg_unknown' }, expectDenied: true },
  ],
  [TOOL.createContact]: [
    { args: { email: 'new@example.com' } },
    { args: { email: 'new@example.com', ...seg } },
  ],
  [TOOL.updateContact]: [{ args: { id: 'ct_1', unsubscribed: true } }],
  [TOOL.deleteContact]: [{ args: { id: 'ct_1' } }],
  [TOOL.addContactToSegment]: [{ args: { ...seg, id: 'ct_1' } }],
  [TOOL.removeContactFromSegment]: [{ args: { ...seg, id: 'ct_1' } }],
  [TOOL.createBroadcast]: [
    { args: { ...seg, from: FROM, subject: 'News' } },
    { args: { ...seg, from: FROM, subject: 'News', send: true }, expectDenied: true },
    { args: { ...seg, from: 'x@unknown-domain.example', subject: 'News' }, expectDenied: true },
  ],
  [TOOL.updateBroadcast]: [
    { args: { ...seg, id: 'brd_1', subject: 'News 2' } },
    { args: { ...seg, id: 'brd_1', from: FROM } },
  ],
  [TOOL.sendBroadcast]: [
    { args: { ...seg, id: 'brd_1', sender_domain: 'notifications.acme.com' } },
    { args: { ...seg, id: 'brd_1' }, expectDenied: true },
    {
      args: { ...seg, id: 'brd_1', sender_domain: 'unknown-domain.example' },
      expectDenied: true,
    },
  ],
  [TOOL.deleteBroadcast]: [{ args: { ...seg, id: 'brd_1' } }],
  [TOOL.describeZones]: [{ args: {} }],
});
