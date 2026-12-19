/**
 * How the `gmail` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7, §7.5.
 * Handbook : docs/handbook/services/gmail.md.
 *
 * Pure. The arguments are read by the classifier's own readers (`requireArg` and the id
 * grammars, `collectRecipients`, `parseQ`, the sensitive-label checks), the ones `classify`
 * prices with; nothing of the owner's labels is read here (invariant 10). An account is one
 * mailbox, the root; who a mail is from or to is a correspondent under it, named by calls and
 * placed by the user's rules on its address (`name`) and its `domain`.
 *
 * - A search bounded by `from:<address>` clauses reads from each sender: `read-from` on each.
 *   A thread fetched (sender unknown until then) or a search the parser cannot bound by its
 *   senders reads from anyone: `read-any-sender` on the mailbox (risk model §3.1, the part on
 *   the parent), plus `bulk-read` when the search is not bounded at all.
 * - A draft or a send has one part per recipient other than the mailbox itself; to the mailbox
 *   alone, one part on the built-in correspondent `self`.
 * - A no-reply sender is the address it is: the user's rules sort it. The 5.x `automated`
 *   case needed the owner's labels to guard it, which a split never sees.
 * - Labels, drafts listed, the mailbox's structure: actions on the mailbox. A label write or a
 *   creation that is, or may be, a Gmail label the owner marked sensitive adds
 *   `sensitive-label-write`; a read that may return one adds `read-sensitive-label`.
 */

import {
  distinctParts,
  ROOT_UNKNOWN,
  rootResourceOf,
  type Part,
  type PartsAccount,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { collectRecipients, parseBareAddress, type EmailAddress } from './address.ts';
import {
  creatableLabel,
  gmailId,
  gmailPartId,
  isLabelOrNested,
  MAX_SEND_RECIPIENTS,
  readMailboxMetadata,
  requireArg,
  requireWritableLabel,
  sensitiveLabelsReadBySearch,
  staleMailboxDenial,
  SYSTEM_LABEL_IDS,
  type GmailMailboxMetadata,
} from './classify.ts';
import { CORRESPONDENT_TYPE, DOMAIN_FIELD, MAILBOX_TYPE, SERVICE_ID, TOOL } from './identity.ts';
import { parseQ } from './q-parser.ts';
import { gmailResourceTypes } from './resource-types.ts';
import { GMAIL_CLASSIFIED_TOOLS } from './tools.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  // On the mailbox.
  readMailbox: a('read-mailbox'),
  readAnySender: a('read-any-sender'),
  readDrafts: a('read-drafts'),
  readSensitiveLabel: a('read-sensitive-label'),
  bulkRead: a('bulk-read'),
  labelWrite: a('label-write'),
  labelCreate: a('label-create'),
  sensitiveLabelWrite: a('sensitive-label-write'),
  // On a correspondent.
  readFrom: a('read-from'),
  draftTo: a('draft-to'),
  sendTo: a('send-to'),
} as const;

export { DOMAIN_FIELD } from './identity.ts';

interface Split {
  readonly mailbox: string;
  readonly out: Part[];
}

function onMailbox(s: Split, action: string): void {
  s.out.push({ type: MAILBOX_TYPE, resource: s.mailbox, action });
}

function onCorrespondent(s: Split, who: EmailAddress, action: string): void {
  s.out.push({
    type: CORRESPONDENT_TYPE,
    resource: who.address,
    action,
    fields: { [DOMAIN_FIELD]: who.domain },
  });
}

function search(s: Split, q: unknown, md: GmailMailboxMetadata): void {
  const parsed = parseQ(typeof q === 'string' ? q : '');
  const senders = parsed.fromAddresses.map((value) => parseBareAddress(value));
  const bounded = senders.length > 0 && !senders.includes(null) && !parsed.hasDisjunction;
  onMailbox(s, ACTION.readMailbox);
  for (const sender of senders) if (sender) onCorrespondent(s, sender, ACTION.readFrom);
  if (!bounded || parsed.hasNegation || parsed.hasUnknownOps) onMailbox(s, ACTION.readAnySender);
  if (!bounded) onMailbox(s, ACTION.bulkRead);
  if (sensitiveLabelsReadBySearch(parsed, md).length > 0) onMailbox(s, ACTION.readSensitiveLabel);
}

/** A thread or an attachment fetched: its sender and its labels are unknown until then. */
function readUnknownSender(s: Split, md: GmailMailboxMetadata): void {
  onMailbox(s, ACTION.readMailbox);
  onMailbox(s, ACTION.readAnySender);
  if (md.sensitive_labels.length > 0) onMailbox(s, ACTION.readSensitiveLabel);
}

/**
 * One part per recipient, the mailbox's own address included (the user's rules on it decide,
 * as on any address); a draft to nobody stays with the mailbox, a part on its own address.
 */
function addressed(
  s: Split,
  recipients: readonly EmailAddress[],
  md: GmailMailboxMetadata,
  action: string,
): void {
  if (recipients.length > 0) {
    for (const recipient of recipients) onCorrespondent(s, recipient, action);
    return;
  }
  const own = parseBareAddress(md.account_email ?? s.mailbox);
  if (own === null)
    throw new Declined("the mailbox's own address is unknown: reconnect the account");
  onCorrespondent(s, own, action);
}

/** Whether a written label is, or may be, a sensitive one (a user label when some are named). */
function maySensitive(label: string, md: GmailMailboxMetadata): boolean {
  if (md.sensitive_labels.length === 0) return false;
  if (md.sensitive_labels.some((s) => isLabelOrNested(label, s))) return true;
  return !SYSTEM_LABEL_IDS.has(label);
}

export function partsOfGmail(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
): PartsOutcome {
  // The mailbox is the account's root, listed first by discovery.
  const mailbox = rootResourceOf(resources, gmailResourceTypes);
  if (mailbox === undefined) return { declined: ROOT_UNKNOWN };
  // One account, one mailbox: a second root is a tree the plugin never listed.
  if (resources.filter((r) => r.type === MAILBOX_TYPE).length > 1) {
    return { declined: 'ambiguous gmail target: this mission has several mailboxes.' };
  }
  const stale = staleMailboxDenial(mailbox, account);
  if (stale !== null) return { declined: stale };
  if (!GMAIL_CLASSIFIED_TOOLS.includes(tool)) return { declined: `unknown gmail tool '${tool}'.` };
  const md = readMailboxMetadata(mailbox, account);
  const s: Split = { mailbox: mailbox.ref, out: [] };
  const need = (key: string, grammar: (v: unknown) => string | null): string | null => {
    const value = requireArg(args, key, grammar);
    if (typeof value !== 'string') throw new Declined(value.denied);
    return value;
  };
  try {
    switch (tool) {
      case TOOL.describeZones:
      case TOOL.listLabels:
        onMailbox(s, ACTION.readMailbox);
        break;
      case TOOL.searchThreads:
        search(s, args.q, md);
        break;
      case TOOL.getThread:
        need('id', gmailId);
        readUnknownSender(s, md);
        break;
      case TOOL.getAttachment:
        need('thread_id', gmailId);
        need('message_id', gmailId);
        need('part', gmailPartId);
        readUnknownSender(s, md);
        break;
      case TOOL.listDrafts:
        onMailbox(s, ACTION.readDrafts);
        break;
      case TOOL.createLabel: {
        const label = need('name', creatableLabel)!;
        onMailbox(s, ACTION.labelCreate);
        if (md.sensitive_labels.some((x) => isLabelOrNested(label, x))) {
          onMailbox(s, ACTION.sensitiveLabelWrite);
        }
        break;
      }
      case TOOL.createDraft: {
        const collected = collectRecipients(args);
        if ('denied' in collected) return { declined: collected.denied };
        addressed(s, collected.recipients, md, ACTION.draftTo);
        break;
      }
      case TOOL.sendMessage:
      case TOOL.sendDraft: {
        if (tool === TOOL.sendDraft) need('id', gmailId);
        const collected = collectRecipients(args);
        if ('denied' in collected) return { declined: collected.denied };
        if (collected.recipients.length === 0) {
          return { declined: 'a send needs at least one recipient in to, cc or bcc.' };
        }
        if (collected.recipients.length > MAX_SEND_RECIPIENTS) {
          return { declined: `a send has at most ${MAX_SEND_RECIPIENTS} recipients.` };
        }
        addressed(s, collected.recipients, md, ACTION.sendTo);
        break;
      }
      case TOOL.labelMessage:
      case TOOL.unlabelMessage:
      case TOOL.labelThread:
      case TOOL.unlabelThread: {
        need('thread_id', gmailId);
        if (tool === TOOL.labelMessage || tool === TOOL.unlabelMessage) need('message_id', gmailId);
        const label = requireWritableLabel(args);
        if (typeof label !== 'string') return { declined: label.denied };
        onMailbox(s, ACTION.labelWrite);
        if (maySensitive(label, md)) onMailbox(s, ACTION.sensitiveLabelWrite);
        break;
      }
      default:
        return { declined: `unknown gmail tool '${tool}'.` };
    }
  } catch (error) {
    if (error instanceof Declined) return { declined: error.message };
    throw error;
  }
  return { parts: distinctParts(s.out) };
}

class Declined extends Error {}

const READS = [ACTION.readMailbox, ACTION.readAnySender, ACTION.readSensitiveLabel];
const LABEL_WRITES = [ACTION.labelWrite, ACTION.sensitiveLabelWrite];

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const gmailToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.describeZones]: [ACTION.readMailbox],
  [TOOL.listLabels]: [ACTION.readMailbox],
  [TOOL.searchThreads]: [
    ACTION.readMailbox,
    ACTION.readFrom,
    ACTION.readAnySender,
    ACTION.bulkRead,
    ACTION.readSensitiveLabel,
  ],
  [TOOL.getThread]: READS,
  [TOOL.getAttachment]: READS,
  [TOOL.listDrafts]: [ACTION.readDrafts],
  [TOOL.createLabel]: [ACTION.labelCreate, ACTION.sensitiveLabelWrite],
  [TOOL.createDraft]: [ACTION.draftTo],
  [TOOL.sendMessage]: [ACTION.sendTo],
  [TOOL.sendDraft]: [ACTION.sendTo],
  [TOOL.labelMessage]: LABEL_WRITES,
  [TOOL.unlabelMessage]: LABEL_WRITES,
  [TOOL.labelThread]: LABEL_WRITES,
  [TOOL.unlabelThread]: LABEL_WRITES,
};
