/**
 * Identity of the `gmail` service — the one place its ids are written.
 *
 * Handbook : docs/handbook/services/gmail.md.
 *
 * `SERVICE_ID` is also written as `service:` and as the prefix of every id
 * in `risk-catalog.yaml`, and in the package name. Everything else — the
 * plugin id, the data-model service, the slices, the credential kind check,
 * the mailbox resource, the tool names — is derived from this module.
 */

import { toolPrefixFor } from '@vaubaan/plugin-sdk';

/** The service id. */
export const SERVICE_ID = 'gmail';

/** `gmail__` : the prefix of every tool name. */
export const TOOL_PREFIX = toolPrefixFor(SERVICE_ID);

/**
 * The MCP tool names, in the order `tools/list` gives them : the synthetic
 * `describe_zones` (no upstream call), the IMAP reads, drafts, the two SMTP
 * sends, then labels.
 */
/** The root resource type (SDK 6): the mailbox, the account itself. */
export const MAILBOX_TYPE = 'mailbox';
/** Who a mail is from or to, under the mailbox: named by calls, never listed. */
export const CORRESPONDENT_TYPE = 'correspondent';

export const TOOL = {
  describeZones: `${TOOL_PREFIX}describe_zones`,
  searchThreads: `${TOOL_PREFIX}search_threads`,
  getThread: `${TOOL_PREFIX}get_thread`,
  getAttachment: `${TOOL_PREFIX}get_attachment`,
  listDrafts: `${TOOL_PREFIX}list_drafts`,
  createDraft: `${TOOL_PREFIX}create_draft`,
  sendMessage: `${TOOL_PREFIX}send_message`,
  sendDraft: `${TOOL_PREFIX}send_draft`,
  listLabels: `${TOOL_PREFIX}list_labels`,
  createLabel: `${TOOL_PREFIX}create_label`,
  labelMessage: `${TOOL_PREFIX}label_message`,
  unlabelMessage: `${TOOL_PREFIX}unlabel_message`,
  labelThread: `${TOOL_PREFIX}label_thread`,
  unlabelThread: `${TOOL_PREFIX}unlabel_thread`,
} as const;

/** A tool name of the plugin. */
export type GmailTool = (typeof TOOL)[keyof typeof TOOL];

/** The rule field of a correspondent beside its address: the domain after the `@`. */
export { CORRESPONDENT_DOMAIN_FIELD as DOMAIN_FIELD } from '@vaubaan/plugin-sdk';
