/**
 * `@vaubaan/plugin-gmail` — the Gmail plugin. It
 * splits the fourteen tools into the actions of `actions.yaml`, on the mailbox
 * or on who a mail is from or to (its correspondents),
 * and executes them over IMAP, and the two sends over SMTP, signed in with
 * the mailbox's app password.
 *
 * Spec     : docs/spec/vaubaan-gateway.md §5 (plugins) ; docs/spec/gateway-risk-model.md §7.
 * ADR      : docs/decisions/gmail-over-imap-with-an-app-password.md ;
 *            docs/decisions/plugin-contract-and-credential-spec.md.
 * Handbook : docs/handbook/services/gmail.md ; guide : plugins/README.md.
 *
 * The plugin imports `@vaubaan/plugin-sdk`, `imapflow`, `nodemailer` and
 * `html-to-text` only. `definePlugin`
 * validates the definition at import time ; the actions YAML is loaded here,
 * once, when the module is first imported (that is, at gateway boot).
 * `createGmailPlugin({ transport, smtp })` builds the same plugin over fake
 * transports for tests.
 */

import {
  catalogPathNextTo,
  definePlugin,
  loadActionsYaml,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';

import {
  creatableLabel,
  gmailId,
  gmailPartId,
  labelRef,
  readMailboxMetadata,
  selectMailbox,
  writableLabel,
} from './call.ts';
import {
  GMAIL_APP_PASSWORDS_URL,
  GMAIL_FIELDS,
  GMAIL_IMAP_HOST,
  GMAIL_IMAP_PORT,
  gmailAccount,
  gmailCredentialFields,
  gmailGuide,
  normalizeAppPassword,
  type GmailAccount,
} from './credential.ts';
import { buildDraft, encodeHeaderValue, withoutBccHeader } from './draft.ts';
import {
  createGmailRuntime,
  hexToImapId,
  imapIdToHex,
  mailboxResource,
  userLabels,
  type GmailRuntimeOptions,
} from './execute.ts';
import { GMAIL_ICON, GMAIL_ICON_COLOR } from './icon.ts';
import { gmailExamples } from './examples.ts';
import { CORRESPONDENT_TYPE, MAILBOX_TYPE, SERVICE_ID } from './identity.ts';
import { ACTION, DOMAIN_FIELD, gmailToolActions, partsOfGmail } from './parts.ts';
import { gmailResourceTypes } from './resource-types.ts';
import { gmailAccountSettings, sensitiveLabelsOfAccount } from './settings.ts';
import { GMAIL_CLASSIFIED_TOOLS, gmailClassifiedToolDeclarations, gmailTools } from './tools.ts';
import { gmailToolTitles } from './tool-titles.ts';
import {
  GMAIL_SMTP_HOST,
  GMAIL_SMTP_PORT,
  GmailSmtpError,
  createNodemailerSmtpTransport,
  nodemailerSmtpTransport,
  smtpError,
} from './smtp.ts';
import { htmlToText, MAX_HTML_BYTES } from './html.ts';
import {
  attachmentsOf,
  bodyPartOf,
  createImapflowTransport,
  imapflowTransport,
  textPartOf,
} from './transport.ts';

// SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts).
export const gmailActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  gmailResourceTypes,
);

export const GMAIL_PLUGIN_VERSION = '5.0.0';

export function createGmailPlugin(options: GmailRuntimeOptions = {}): ServicePlugin {
  const runtime = createGmailRuntime(options);
  return definePlugin({
    id: SERVICE_ID,
    displayName: 'Gmail',
    icon: GMAIL_ICON,
    iconColor: GMAIL_ICON_COLOR,
    version: GMAIL_PLUGIN_VERSION,
    description:
      'Search, read (HTML and attachments included), draft, label and create labels in a Gmail mailbox over IMAP, and send messages and drafts over SMTP, with an app password, under permissions written with the labels the owner gives the correspondents.',
    summary:
      'One account is one Gmail or Google Workspace mailbox, connected with an app password and reached over IMAP, and over SMTP to send; its one resource is the mailbox, and a mission gets it whole. The owner sorts the correspondents into labels, by address pattern or by hand, and a mission picks the labels whose correspondents it may read from and write to. A call to several recipients needs each of their labels.',
    manualRevocation: `Delete the app password named "Vaubaan Gateway" at ${GMAIL_APP_PASSWORDS_URL}, in the Google Account of the mailbox.`,
    docsUrl: 'https://github.com/vaubaan/gateway/blob/main/docs/handbook/services/gmail.md',
    tools: gmailTools,
    toolTitles: gmailToolTitles,
    examples: gmailExamples,
    credential: runtime.credential,
    accountSettings: gmailAccountSettings,
    resourceTypes: gmailResourceTypes,
    actions: gmailActions,
    toolActions: gmailToolActions,
    parts: partsOfGmail,
    execute: runtime.execute,
    discoverResources: runtime.discoverResources,
  });
}

export const gmailPlugin: ServicePlugin = createGmailPlugin();

/** The credential spec of the shipped plugin, `verify` bound to the real transport. */
export const gmailCredentialSpec = gmailPlugin.credential;

export default gmailPlugin;

export {
  ACTION,
  CORRESPONDENT_TYPE,
  DOMAIN_FIELD,
  gmailResourceTypes,
  gmailToolActions,
  MAILBOX_TYPE,
  partsOfGmail,
  gmailAccountSettings,
  sensitiveLabelsOfAccount,
  MAX_HTML_BYTES,
  creatableLabel,
  gmailPartId,
  attachmentsOf,
  bodyPartOf,
  htmlToText,
  GMAIL_APP_PASSWORDS_URL,
  GMAIL_CLASSIFIED_TOOLS,
  GMAIL_FIELDS,
  GMAIL_IMAP_HOST,
  GMAIL_IMAP_PORT,
  GMAIL_SMTP_HOST,
  GMAIL_SMTP_PORT,
  GmailSmtpError,
  buildDraft,
  createGmailRuntime,
  createImapflowTransport,
  createNodemailerSmtpTransport,
  encodeHeaderValue,
  gmailAccount,
  gmailClassifiedToolDeclarations,
  gmailCredentialFields,
  gmailGuide,
  gmailId,
  gmailToolTitles,
  gmailTools,
  hexToImapId,
  imapflowTransport,
  imapIdToHex,
  labelRef,
  mailboxResource,
  nodemailerSmtpTransport,
  normalizeAppPassword,
  readMailboxMetadata,
  selectMailbox,
  smtpError,
  textPartOf,
  userLabels,
  withoutBccHeader,
  writableLabel,
};
export type { GmailMailboxMetadata } from './call.ts';
export type { GmailAccount };
export type { GmailRuntime, GmailRuntimeOptions } from './execute.ts';
export { SERVICE_ID, TOOL, TOOL_PREFIX } from './identity.ts';
export { EXAMPLE_MAILBOX, EXAMPLE_OTHER_MAILBOX, gmailExamples } from './examples.ts';
export type { GmailTool } from './identity.ts';
export type {
  GmailSmtpErrorCode,
  GmailSmtpTransport,
  SmtpClient,
  SmtpClientFactory,
  SmtpClientOptions,
  SmtpMail,
  SmtpReceipt,
} from './smtp.ts';
export type {
  GmailImapSession,
  GmailSessionOptions,
  GmailTransport,
  ImapAddress,
  ImapAttachment,
  ImapBody,
  ImapFetchOptions,
  ImapPartContent,
  ImapMailbox,
  ImapMessage,
  ImapSearch,
  ImapStore,
} from './transport.ts';
export { parseQ as parseGmailQ } from './q-parser.ts';
export type { QParsed as GmailQParsed } from './q-parser.ts';
