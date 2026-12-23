/**
 * Classifier of the `gmail` service : `(tool, args, resources, account) → slices`.
 *
 * Spec : docs/spec/gateway-risk-model.md §3, §4.4, §7 ; docs/spec/vaubaan-gateway.md §10
 *        ("a classification error is a security hole").
 * Handbook : docs/handbook/services/gmail.md.
 *
 * Pure : no IO, no credential, no `Date`. Gmail is judged by **who** a mail is
 * from or to, not by containment. The owner labels the correspondents (by
 * address pattern or by hand) ; the host hands those labels to the classifier
 * (`ClassifyAccount.labels`), which names, at the `correspondent` level of
 * each slice, the labels an address carries, or `unlabelled`
 * (`correspondent[partners].send-to.W`). The host reads the label there and
 * the mission accepts the permission per label (`gmail[partners].send-to`).
 *
 * It fails closed : what it cannot read costs the worst case or refuses the
 * call, never less. Modelling rules (handbook) :
 *
 *   1. `get_thread` and `get_attachment` read from `unlabelled` : the sender
 *      is unknown until the thread is fetched. Agents search first.
 *   2. A `search_threads` query is bounded only when it is a pure conjunction
 *      holding at least one positive `from:<full address>`. Anything else —
 *      `OR`, grouping, quoting, a `from:` that is not one address, no `from:`
 *      at all — reads from `unlabelled` and adds `bulk-marker.R`. A negation
 *      or an operator the parser does not model adds `unlabelled` too.
 *   3. A sender is `automated` (a built-in case, outside the labels) only
 *      when the local part of its full address *is* a well-known no-reply
 *      name and the address carries a label of the owner.
 *   4. When the owner names sensitive Gmail labels (the account's setting), every read carries the
 *      `sensitive-label` marker : `get_thread` always, a search for each
 *      label its query does not provably exclude with `-label:<name>`.
 *   5. Every recipient of a draft or a send is parsed strictly ; one that
 *      does not parse refuses the call. Each distinct label among the
 *      recipients is a slice of its own, so each must be accepted, and each
 *      line is charged (risk model §4.4). An address carrying two labels
 *      brings both. The mailbox's own address is outside the labels : a call
 *      to it alone is `to-zone[self]` / `send-zone[self]`.
 *   6. A label write needs well-formed ids and a label ; `TRASH` and `SPAM`
 *      are refused ; a label that is, or may be, a sensitive one adds
 *      `sensitive-label[l].W`.
 *   7. One mission, one mailbox : zero gmail resources is denied, two or more
 *      is denied as ambiguous (no argument selects a mailbox today).
 *   8. `send_draft` is priced on the recipients its arguments declare ;
 *      `execute` reads the draft and refuses it, unsent, when it holds any
 *      other.
 */

import {
  ANY_IDENT,
  identSegment,
  labelsOfIdentifier,
  NOT_LABELLED,
  type ClassifyAccount,
  type ClassifyOutcome,
  type IdentifierLabel,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { collectRecipients, parseBareAddress, type EmailAddress } from './address.ts';
import {
  type GmailMailboxMetadata,
  readMailboxMetadata,
  MAX_SEND_RECIPIENTS,
  gmailId,
  gmailPartId,
  requireArg,
  isLabelOrNested,
  creatableLabel,
  SYSTEM_LABEL_IDS,
  requireWritableLabel,
  sensitiveLabelsReadBySearch,
  selectMailbox,
  staleMailboxDenial,
} from './call.ts';
import { CORRESPONDENT_LEVEL } from './paths.ts';
import { parseQ } from './q-parser.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { GMAIL_CLASSIFIED_TOOLS } from './tools.ts';

/** Keys of `Resource.metadata` the classifier reads. One source of truth for the UI and the tests. */
export const GMAIL_METADATA_KEYS = ['account_email'] as const;

/**
 * Well-known no-reply local parts — a sender whose local part **is** one of
 * them, on an address carrying a label of the owner, is `automated`. On an
 * address no label is given to, the local part is chosen by the sender and
 * decides nothing. Deliberately narrow : the universe of automated senders
 * is not enumerable, and a substring match would turn `supportive.ceo@` into
 * an automated sender.
 */
export const KNOWN_AUTOMATED_LOCAL_PARTS: ReadonlySet<string> = new Set([
  'no-reply',
  'noreply',
  'do-not-reply',
  'donotreply',
  'notifications',
  'alerts',
  'support',
]);

// ─── Correspondents ────────────────────────────────────────────────────────

/** What the classifier knows of the people a call names : the mailbox and the owner's labels. */
export interface Correspondents {
  readonly md: GmailMailboxMetadata;
  /** The owner's labels of the account (`ClassifyAccount.labels`) ; empty : no one is labelled. */
  readonly labels: readonly IdentifierLabel[];
}

/** The labels the owner gave an address, by pattern or by hand ; `['unlabelled']` when none. */
export function correspondentLabels(
  address: EmailAddress,
  labels: readonly IdentifierLabel[],
): string[] {
  return labelsOfIdentifier(labels, CORRESPONDENT_LEVEL, address.address);
}

/** Whether an address carries a label of the owner. */
function isLabelled(address: EmailAddress, labels: readonly IdentifierLabel[]): boolean {
  return !correspondentLabels(address, labels).includes(NOT_LABELLED);
}

/** Built-in reading of one sender : `automated`, or the labels it carries. */
export function senderLabels(
  sender: EmailAddress,
  labels: readonly IdentifierLabel[],
): 'automated' | string[] {
  if (KNOWN_AUTOMATED_LOCAL_PARTS.has(sender.local) && isLabelled(sender, labels)) {
    return 'automated';
  }
  return correspondentLabels(sender, labels);
}

/**
 * The labels of a recipient set : every distinct label of a recipient that is
 * not the mailbox itself, in order of first appearance. Empty when every
 * recipient is the mailbox (or there is none) : the call is to `self`.
 */
export function recipientLabels(
  recipients: readonly EmailAddress[],
  who: Correspondents,
): string[] {
  const found: string[] = [];
  for (const recipient of recipients) {
    if (who.md.account_email !== null && recipient.address === who.md.account_email) continue;
    for (const label of correspondentLabels(recipient, who.labels)) {
      if (!found.includes(label)) found.push(label);
    }
  }
  return found;
}

// ─── Slice helpers ─────────────────────────────────────────────────────────

function slice(action: 'R' | 'W', segments: readonly SliceSegment[]): Slice {
  return { service: SERVICE_ID, path: segments, action };
}
const name = (value: string): SliceSegment => ({ kind: 'name', value });
const ident = (value: string): SliceSegment => ({ kind: 'ident', value });

/** A slice at the correspondents of one label : `mailbox.correspondent[<label>].<what>`. */
const correspondentSlice = (action: 'R' | 'W', label: string, what: string): Slice =>
  slice(action, [name('mailbox'), name(CORRESPONDENT_LEVEL), ident(label), name(what)]);

/** A read of mail from no label of the owner : the worst case of a read. */
const fromUnlabelled = (): Slice => correspondentSlice('R', NOT_LABELLED, 'from');

const automatedSlice = (): Slice =>
  slice('R', [name('mailbox'), name('from-zone'), ident('automated')]);

/** `sensitive-label[<name>]` ; `*` when the owner's label name is not a legal slice identifier. */
function sensitiveLabelSlice(action: 'R' | 'W', label: string | null): Slice {
  const segment = label !== null ? identSegment(label) : ANY_IDENT;
  return slice(action, [name('mailbox'), name('sensitive-label'), segment]);
}

/**
 * The sensitive-label marker of a label write, if any. A label that names a
 * sensitive label (or one nested under it) carries that label ; a label the
 * classifier cannot resolve — anything but a system label id, when the
 * owner names sensitive Gmail labels — carries `*`.
 */
function sensitiveLabelWritten(label: string, md: GmailMailboxMetadata): Slice | null {
  if (md.sensitive_labels.length === 0) return null;
  const named = md.sensitive_labels.find((s) => isLabelOrNested(label, s));
  if (named !== undefined) return sensitiveLabelSlice('W', named);
  if (SYSTEM_LABEL_IDS.has(label)) return null;
  return sensitiveLabelSlice('W', null);
}

// ─── search_threads ────────────────────────────────────────────────────────

/**
 * Slices of a search. Who sent the mail is the whole security model of the
 * plugin, so a query the parser does not fully bound reads from `unlabelled`
 * and costs the bulk marker, never less.
 */
function classifySearch(q: unknown, who: Correspondents): Slice[] {
  const parsed = parseQ(typeof q === 'string' ? q : '');
  const senders = parsed.fromAddresses.map((value) => parseBareAddress(value));
  const labels = new Set<string>();
  let automated = false;
  for (const sender of senders) {
    if (!sender) continue;
    const read = senderLabels(sender, who.labels);
    if (read === 'automated') automated = true;
    else for (const label of read) labels.add(label);
  }

  // Bounded : a pure conjunction with at least one positive `from:`, each one a full address.
  const bounded = senders.length > 0 && !senders.includes(null) && !parsed.hasDisjunction;
  if (!bounded || parsed.hasNegation || parsed.hasUnknownOps) labels.add(NOT_LABELLED);

  const slices: Slice[] = [slice('R', [name('mailbox'), name('label'), ANY_IDENT])];
  if (automated) slices.push(automatedSlice());
  for (const label of labels) slices.push(correspondentSlice('R', label, 'from'));
  if (!bounded) slices.push(slice('R', [name('mailbox'), name('bulk-marker')]));
  for (const label of sensitiveLabelsReadBySearch(parsed, who.md)) {
    slices.push(sensitiveLabelSlice('R', label));
  }
  return slices;
}

// ─── Classifier ────────────────────────────────────────────────────────────

/**
 * Classify a Gmail tool call into the slices it touches. `denied` for an
 * unknown tool, when the mission has no single mailbox, or when an argument
 * cannot be read safely ; otherwise one or more slices the catalog matches.
 */
export function classifyGmail(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: ClassifyAccount,
): ClassifyOutcome {
  const mailbox = selectMailbox(resources);
  if ('denied' in mailbox) return mailbox;
  const stale = staleMailboxDenial(mailbox, account);
  if (stale !== null) return { denied: stale };
  if (!GMAIL_CLASSIFIED_TOOLS.includes(tool)) {
    return { denied: `unknown gmail tool '${tool}'.` };
  }
  const md = readMailboxMetadata(mailbox, account);
  const who: Correspondents = { md, labels: account?.labels ?? [] };

  switch (tool) {
    // Synthetic Vaubaan tool — returns the correspondents' labels and the sensitive labels, read-only.
    case TOOL.describeZones:
      return { slices: [slice('R', [name('mailbox'), name('label'), ANY_IDENT])] };

    case TOOL.searchThreads:
      return { slices: classifySearch(args.q, who) };

    // Worst case : neither the sender nor the labels are known until the thread is fetched,
    // so it reads from `unlabelled`.
    case TOOL.getThread: {
      const tid = requireArg(args, 'id', gmailId);
      if (typeof tid !== 'string') return tid;
      const slices: Slice[] = [
        slice('R', [name('mailbox'), name('thread'), ident(tid), name('message'), ANY_IDENT]),
        fromUnlabelled(),
      ];
      if (md.sensitive_labels.length > 0) slices.push(sensitiveLabelSlice('R', null));
      return { slices };
    }

    // Like get_thread : the sender and the labels are unknown before the fetch.
    case TOOL.getAttachment: {
      const tid = requireArg(args, 'thread_id', gmailId);
      if (typeof tid !== 'string') return tid;
      const mid = requireArg(args, 'message_id', gmailId);
      if (typeof mid !== 'string') return mid;
      const part = requireArg(args, 'part', gmailPartId);
      if (typeof part !== 'string') return part;
      const slices: Slice[] = [
        slice('R', [name('mailbox'), name('thread'), ident(tid), name('message'), ident(mid)]),
        fromUnlabelled(),
      ];
      if (md.sensitive_labels.length > 0) slices.push(sensitiveLabelSlice('R', null));
      return { slices };
    }

    case TOOL.createLabel: {
      const label = requireArg(args, 'name', creatableLabel);
      if (typeof label !== 'string') return label;
      const slices: Slice[] = [slice('W', [name('mailbox'), name('label'), identSegment(label)])];
      const named = md.sensitive_labels.find((s) => isLabelOrNested(label, s));
      if (named !== undefined) slices.push(sensitiveLabelSlice('W', named));
      return { slices };
    }

    case TOOL.listDrafts:
      return { slices: [slice('R', [name('mailbox'), name('draft'), ANY_IDENT])] };

    // Each label among the recipients is a permission of its own ; the mailbox alone is `self`.
    case TOOL.createDraft: {
      const collected = collectRecipients(args);
      if ('denied' in collected) return collected;
      const labels = recipientLabels(collected.recipients, who);
      if (labels.length === 0) {
        return { slices: [slice('W', [name('mailbox'), name('to-zone'), ident('self')])] };
      }
      return { slices: labels.map((label) => correspondentSlice('W', label, 'draft-to')) };
    }

    // Irreversible : a sent message cannot be called back. One slice per label among the
    // recipients ; removing the sent draft from Drafts is part of the send, not a draft write.
    case TOOL.sendMessage:
    case TOOL.sendDraft: {
      if (tool === TOOL.sendDraft) {
        const id = requireArg(args, 'id', gmailId);
        if (typeof id !== 'string') return id;
      }
      const collected = collectRecipients(args);
      if ('denied' in collected) return collected;
      if (collected.recipients.length === 0) {
        return { denied: 'a send needs at least one recipient in to, cc or bcc.' };
      }
      if (collected.recipients.length > MAX_SEND_RECIPIENTS) {
        return { denied: `a send has at most ${MAX_SEND_RECIPIENTS} recipients.` };
      }
      const labels = recipientLabels(collected.recipients, who);
      if (labels.length === 0) {
        return { slices: [slice('W', [name('mailbox'), name('send-zone'), ident('self')])] };
      }
      return { slices: labels.map((label) => correspondentSlice('W', label, 'send-to')) };
    }

    case TOOL.listLabels:
      return { slices: [slice('R', [name('mailbox'), name('label'), ANY_IDENT])] };

    case TOOL.labelMessage:
    case TOOL.unlabelMessage: {
      const tid = requireArg(args, 'thread_id', gmailId);
      if (typeof tid !== 'string') return tid;
      const mid = requireArg(args, 'message_id', gmailId);
      if (typeof mid !== 'string') return mid;
      const label = requireWritableLabel(args);
      if (typeof label !== 'string') return label;
      const target = [name('mailbox'), name('thread'), ident(tid), name('message'), ident(mid)];
      return { slices: labelWriteSlices([...target, name('label')], label, md) };
    }

    case TOOL.labelThread:
    case TOOL.unlabelThread: {
      const tid = requireArg(args, 'thread_id', gmailId);
      if (typeof tid !== 'string') return tid;
      const label = requireWritableLabel(args);
      if (typeof label !== 'string') return label;
      const target = [name('mailbox'), name('thread'), ident(tid), name('label')];
      return { slices: labelWriteSlices(target, label, md) };
    }

    default:
      return { denied: `unknown gmail tool '${tool}'.` };
  }
}

/** The containment slice of a label write, plus the sensitive-label marker when it applies. */
function labelWriteSlices(
  target: readonly SliceSegment[],
  label: string,
  md: GmailMailboxMetadata,
): Slice[] {
  const sensitive = sensitiveLabelWritten(label, md);
  return sensitive ? [slice('W', target), sensitive] : [slice('W', target)];
}
