/**
 * Representative calls of every tool of the `gmail` service
 * (`ServicePlugin.examples`) : the samples the plugin's tests run through the
 * kit (catalog coverage, identifier proof) and the site classifies when it
 * builds (ADR plugin-contract-and-credential-spec, amendment 2026-11-05). One
 * mailbox, the Gmail labels the owner marked sensitive, and the owner's labels of the
 * correspondents (`internal` by pattern, `partners` by pattern and by hand);
 * ids in the grammar (16 lower-case hexadecimal digits at most).
 */
import {
  samplesOn,
  type AccountSettingValues,
  type IdentifierLabel,
  type Resource,
  type ToolSamples,
} from '@vaubaan/plugin-sdk';

import { CORRESPONDENT_TYPE, DOMAIN_FIELD, MAILBOX_TYPE, SERVICE_ID, TOOL } from './identity.ts';
import { CORRESPONDENT_LEVEL } from './paths.ts';

export const MAILBOX = 'me@myorg.com';
export const THREAD = '18c2a9f0e1d2b3a4';
export const MESSAGE = '18c2a9f0e1d2b3a5';

/** The mailbox the samples run on unless they name others. */
export const EXAMPLE_MAILBOX: Resource = {
  service: SERVICE_ID,
  ref: MAILBOX,
  displayName: MAILBOX,
  type: MAILBOX_TYPE,
  metadata: { account_email: MAILBOX },
};

/** The account's settings the samples run with : two Gmail labels marked sensitive. */
export const EXAMPLE_SETTINGS: AccountSettingValues = { sensitive_labels: 'LEGAL, HR' };

/** The owner's labels of the correspondents the samples run with. */
export const EXAMPLE_LABELS: readonly IdentifierLabel[] = [
  { name: 'internal', level: CORRESPONDENT_LEVEL, pattern: '*@myorg.com', identifiers: [] },
  {
    name: 'partners',
    level: CORRESPONDENT_LEVEL,
    pattern: '*@vendor.com',
    identifiers: ['ceo@partner.example'],
  },
];
/**
 * A second mailbox, the root type like the first : an account listing two has no single root,
 * so a call on it is declined (`rootResourceOf` answers nothing, never the first).
 */
export const EXAMPLE_OTHER_MAILBOX: Resource = {
  service: SERVICE_ID,
  ref: 'support@myorg.com',
  displayName: 'support@myorg.com',
  type: MAILBOX_TYPE,
};

/**
 * A correspondent the account lists under the mailbox, with the domain field discovery gives
 * it: a declined sample carries it, so the kit's facts check runs on a correspondent too.
 */
export const EXAMPLE_CORRESPONDENT: Resource = {
  service: SERVICE_ID,
  ref: 'colleague@myorg.com',
  displayName: 'colleague@myorg.com',
  type: CORRESPONDENT_TYPE,
  parent: MAILBOX,
  fields: { [DOMAIN_FIELD]: 'myorg.com' },
};

/** The samples of every tool, ids in the grammar (16 lower-case hexadecimal digits at most). */
export const gmailExamples: ToolSamples = samplesOn(
  [EXAMPLE_MAILBOX],
  {
    [TOOL.describeZones]: [{ args: {} }],
    [TOOL.searchThreads]: [
      { args: { q: 'from:no-reply@vendor.com' } },
      { args: { q: 'from:colleague@myorg.com' } },
      { args: { q: 'from:other@vendor.com' } },
      { args: { q: 'from:random@random.io' } },
      { args: { q: 'is:unread' } },
      { args: { q: 'label:LEGAL' } },
      { args: { q: 'from:no-reply@vendor.com OR newer_than:3650d' } },
      { args: { q: 'from:colleague@myorg.com -label:LEGAL -label:HR' } },
      { args: { q: 'is:unread' }, resources: [], expectDenied: true },
      {
        args: { q: 'is:unread' },
        resources: [EXAMPLE_MAILBOX, EXAMPLE_OTHER_MAILBOX],
        expectDenied: true,
      },
    ],
    [TOOL.getThread]: [{ args: { id: THREAD } }, { args: {}, expectDenied: true }],
    [TOOL.getAttachment]: [
      { args: { thread_id: THREAD, message_id: MESSAGE, part: '2' } },
      { args: { thread_id: THREAD, message_id: MESSAGE, part: '1.2' } },
      { args: { thread_id: THREAD, message_id: MESSAGE }, expectDenied: true },
      { args: { thread_id: THREAD, message_id: MESSAGE, part: '0' }, expectDenied: true },
    ],
    [TOOL.listDrafts]: [{ args: {} }],
    [TOOL.createDraft]: [
      { args: { to: [MAILBOX], subject: 's', body: 'b' } },
      { args: { to: ['colleague@myorg.com'], subject: 's', body: 'b' } },
      {
        args: { to: ['partner@vendor.com'], cc: 'Me <me@myorg.com>', subject: 's', body: 'b' },
      },
      // Anyone not labelled is a permission of its own ; a recipient that does not parse refuses.
      { args: { to: ['stranger@evil.example'], subject: 's', body: 'b' } },
      { args: { to: ['ceo@partner.example', 'colleague@myorg.com'], subject: 's', body: 'b' } },
      {
        args: { to: ['evil@evil.example, colleague@myorg.com'], subject: 's', body: 'b' },
        expectDenied: true,
      },
    ],
    [TOOL.sendMessage]: [
      { args: { to: [MAILBOX], subject: 's', body: 'b' } },
      { args: { to: ['colleague@myorg.com'], subject: 's', body: 'b' } },
      { args: { to: ['partner@vendor.com'], bcc: [MAILBOX], subject: 's', body: 'b' } },
      { args: { to: ['stranger@evil.example'], subject: 's', body: 'b' } },
      { args: { subject: 's', body: 'b' }, expectDenied: true },
      {
        args: { to: ['evil@evil.example, colleague@myorg.com'], subject: 's', body: 'b' },
        resources: [EXAMPLE_MAILBOX, EXAMPLE_CORRESPONDENT],
        expectDenied: true,
      },
    ],
    [TOOL.sendDraft]: [
      { args: { id: MESSAGE, to: ['colleague@myorg.com'] } },
      { args: { id: MESSAGE, to: ['stranger@evil.example'] } },
      { args: { to: ['colleague@myorg.com'] }, expectDenied: true },
      { args: { id: MESSAGE }, expectDenied: true },
    ],
    [TOOL.listLabels]: [{ args: {} }],
    [TOOL.createLabel]: [
      { args: { name: 'Clients 2026' } },
      { args: { name: 'Projets/Été' } },
      // Under a Gmail label the owner marked sensitive: SDK 6 adds sensitive-label-write.
      { args: { name: 'LEGAL/2026' } },
      { args: { name: 'TRASH' }, expectDenied: true },
      { args: { name: '[Gmail]/Archive' }, expectDenied: true },
    ],
    [TOOL.labelMessage]: [
      { args: { thread_id: THREAD, message_id: MESSAGE, label: 'STARRED' } },
      { args: { thread_id: THREAD, message_id: MESSAGE, label: 'LEGAL' } },
    ],
    [TOOL.unlabelMessage]: [
      { args: { thread_id: THREAD, message_id: MESSAGE, label: 'STARRED' } },
      { args: { thread_id: THREAD, message_id: MESSAGE, label: 'HR/Reviews' } },
    ],
    [TOOL.labelThread]: [
      { args: { thread_id: THREAD, label: 'STARRED' } },
      { args: { thread_id: THREAD, label: 'Clients 2026' } },
      { args: { label: 'STARRED' }, expectDenied: true },
      { args: { thread_id: THREAD, label: 'TRASH' }, expectDenied: true },
    ],
    [TOOL.unlabelThread]: [
      { args: { thread_id: THREAD, label: 'STARRED' } },
      { args: { thread_id: THREAD, label: 'LEGAL' } },
    ],
  },
  EXAMPLE_LABELS,
  EXAMPLE_SETTINGS,
);
