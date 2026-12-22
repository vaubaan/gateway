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
  type AccountSettingValues,
  type ClassifyAccount,
  type ClassifyOutcome,
  type IdentifierLabel,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { collectRecipients, parseBareAddress, type EmailAddress } from './address.ts';
import { GMAIL_FIELDS } from './credential.ts';
import { CORRESPONDENT_LEVEL } from './paths.ts';
import { parseQ, type QParsed } from './q-parser.ts';
import { sensitiveLabelsOfAccount } from './settings.ts';
import { MAILBOX_TYPE, SERVICE_ID, TOOL } from './identity.ts';
import { GMAIL_CLASSIFIED_TOOLS } from './tools.ts';

// ─── What the classifier knows of the mailbox ──────────────────────────────

/** The facts the classifier reads : the mailbox's address, and the owner's sensitive labels. */
export interface GmailMailboxMetadata {
  /**
   * Gmail labels the owner treats as sensitive (`Legal`, `HR`…), from the account's settings
   * (`sensitive_labels`), never from the resource.
   */
  readonly sensitive_labels: readonly string[];
  /** The authenticated mailbox address ; drives `self`. Defaults to the resource ref. */
  readonly account_email: string | null;
}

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

/**
 * What the classifier knows of a mailbox : its address from the resource, the sensitive labels
 * from the account's settings (none when the host gives none).
 */
export function readMailboxMetadata(
  resource: Resource,
  account?: { readonly settings?: AccountSettingValues },
): GmailMailboxMetadata {
  const raw: Readonly<Record<string, unknown>> = resource.metadata ?? {};
  const accountEmail =
    typeof raw.account_email === 'string' && raw.account_email.includes('@')
      ? raw.account_email
      : resource.ref.includes('@')
        ? resource.ref
        : null;
  return {
    sensitive_labels: sensitiveLabelsOfAccount(account),
    account_email: accountEmail ? accountEmail.toLowerCase() : null,
  };
}

/**
 * Where an agent reads who a correspondent is sorted to: the mission's catalog. SDK 6 sorts the
 * correspondents by the user's labels and rules, which the mission's catalog shows; this plugin
 * holds no list of them, so `describe_zones` answers this sentence, never a list.
 */
export const CORRESPONDENT_LABELS_IN_THE_CATALOG =
  "The labels of the people this mailbox reads from and writes to, with their rules, are in the mission's catalog: GET /mcp/catalog with the mission's key (or the tool vaubaan__get_catalog), under the account of this call, resource type `correspondent`. An address the catalog does not list yet is placed by the first of those rules that matches it; a rule shown only by its rank above that one belongs to a label outside the mission, so where the address goes is then not certain.";

/**
 * What `describe_zones` answers: the mailbox, the Gmail labels the account marks sensitive, and
 * where the labels of the correspondents are read (the mission's catalog).
 */
export function describeZones(
  mailbox: Resource,
  settings?: AccountSettingValues,
): Record<string, unknown> {
  return {
    mailbox: mailbox.ref,
    sensitive_labels: sensitiveLabelsOfAccount({ settings }),
    labels_of_people: CORRESPONDENT_LABELS_IN_THE_CATALOG,
  };
}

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

// ─── Argument validation ───────────────────────────────────────────────────

/**
 * Longest thread or message id accepted : the lower-case hexadecimal of a
 * 64-bit `X-GM-THRID` / `X-GM-MSGID`, as the Gmail API prints it.
 */
export const MAX_GMAIL_ID_LENGTH = 16;
/** Longest label accepted (Gmail caps a label name at 225 characters). */
export const MAX_LABEL_LENGTH = 225;

/** Most recipients of one send, To, Cc and Bcc together (Gmail's own limit over SMTP). */
export const MAX_SEND_RECIPIENTS = 100;

/** Longest MIME part number accepted (`1.2.3`), in characters. */
export const MAX_PART_LENGTH = 32;

const GMAIL_ID = new RegExp(`^[0-9a-f]{1,${MAX_GMAIL_ID_LENGTH}}$`);
/** One number of a part number : 1 to 9999, no leading zero. */
const PART_NUMBER = /^[1-9][0-9]{0,3}$/;
/**
 * What a label name may hold : letters, marks and digits of any script, the
 * space, and common punctuation. Never a control character, a quote, a
 * backslash, `*` / `%` (IMAP's `LIST` wildcards), braces (an IMAP literal
 * starts with `{`), brackets (`[Gmail]`) or angle brackets.
 */
const LABEL_CHAR = /^[\p{L}\p{M}\p{N} _.,;:!?'’&+()@#=~^$€£«»–—/-]$/u;

/**
 * A Gmail thread or message id, or `null` : 1 to 16 lower-case hexadecimal
 * digits, the Gmail API's spelling of the 64-bit `X-GM-THRID` / `X-GM-MSGID`
 * the IMAP server numbers them with. The id lands in a slice and, converted
 * to its decimal value, in an IMAP `SEARCH` ; a value outside the grammar is
 * refused, never escaped or normalised. The one check `classify` and
 * `execute` share (ADR plugin-identifiers-one-grammar-for-classify-and-execute).
 */
export function gmailId(value: unknown): string | null {
  return typeof value === 'string' && GMAIL_ID.test(value) ? value : null;
}

/**
 * A MIME part number of a message (`2`, `1.2`), or `null` : numbers from 1,
 * separated by dots, bounded. The `part` of `get_attachment` lands in an IMAP
 * `FETCH BODY[<part>]` ; shared with `execute`, like `gmailId`.
 */
export function gmailPartId(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_PART_LENGTH) return null;
  // Split on the dots, each number checked alone : no repeated group to backtrack in.
  return value.split('.').every((n) => PART_NUMBER.test(n)) ? value : null;
}

/**
 * A label argument, or `null` : a system label id (`INBOX`) or a user label
 * name as `list_labels` returns it, nested with `/` — `Clients 2026`,
 * `Factures payées`, `Projets/Été`. At most `MAX_LABEL_LENGTH` characters,
 * each one of `LABEL_CHAR` (no control character, CR or LF, quote,
 * backslash, wildcard, brace or bracket) ; no segment empty, `.` or `..`, and
 * no blank at either end of the name or of a segment. Over IMAP the name is
 * a mailbox name, which `imapflow` sends quoted, in modified UTF-7. Shared
 * with `execute`, like `gmailId`.
 */
export function labelRef(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  if ([...value].length > MAX_LABEL_LENGTH) return null;
  for (const ch of value) if (!LABEL_CHAR.test(ch)) return null;
  return value
    .split('/')
    .every((seg) => seg !== '' && seg !== '.' && seg !== '..' && seg === seg.trim())
    ? value
    : null;
}

/** A required identifier argument checked by its grammar, or the denial that names it. */
export function requireArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
  grammar: (value: unknown) => string | null,
): string | { denied: string } {
  const value = args[key];
  if (typeof value !== 'string' || value.length === 0) return { denied: `${key}: missing.` };
  return grammar(value) ?? { denied: `${key}: malformed.` };
}

// ─── Labels ────────────────────────────────────────────────────────────────

/**
 * Comparison key of a label name : Gmail's search syntax is case-insensitive
 * and writes a space or a `/` of the name as `-` (`label:legal-contracts`) ;
 * the name is compared in Unicode NFC, so `Été` typed composed or decomposed
 * is one label.
 */
const labelKey = (label: string): string =>
  label
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s/]+/g, '-');

/** `candidate` is `parent` or a label nested under it (`legal/contracts`, `legal-contracts`). */
export function isLabelOrNested(candidate: string, parent: string): boolean {
  const c = labelKey(candidate);
  const p = labelKey(parent);
  return c === p || c.startsWith(`${p}-`);
}

/** Label ids that move a message to the bin or to spam : a deletion, which no risk models. */
const DELETING_LABELS: ReadonlySet<string> = new Set(['TRASH', 'SPAM']);

/**
 * A label a write may name, or `null` : `labelRef`, and never `TRASH` or
 * `SPAM` in any case. The one check of a written label, for `classify` and
 * `execute`.
 */
export function writableLabel(value: unknown): string | null {
  const label = labelRef(value);
  return label !== null && !DELETING_LABELS.has(label.toUpperCase()) ? label : null;
}

/** Prefixes of Gmail's system folders, whatever the locale's product name. */
const SYSTEM_CONTAINER_PREFIXES = ['[gmail]', '[google mail]'];

/**
 * A label `create_label` may name, or `null` : `labelRef`, and none of the
 * system label ids (`INBOX`, `TRASH`, `SPAM`, `CATEGORY_*`…, in any case),
 * and nothing under Gmail's system container (`[Gmail]/…`). The server
 * check (the name exists, or is a special-use folder) is `execute`'s.
 */
export function creatableLabel(value: unknown): string | null {
  const label = labelRef(value);
  if (label === null) return null;
  const upper = label.toUpperCase();
  const first = upper.split('/')[0] ?? upper;
  if (SYSTEM_LABEL_IDS.has(first) || DELETING_LABELS.has(first)) return null;
  const lower = label.toLowerCase();
  if (SYSTEM_CONTAINER_PREFIXES.some((p) => lower === p || lower.startsWith(`${p}/`))) return null;
  return label;
}

/**
 * System label ids a write may name. Any other value is a user label name,
 * which may be, or be nested under, one of the owner's sensitive labels ;
 * only these ids are known not to be one. `execute` writes four of them
 * (`INBOX`, `STARRED`, `IMPORTANT`, `UNREAD`) and refuses the others, which
 * IMAP does not expose as writable labels.
 */
export const SYSTEM_LABEL_IDS: ReadonlySet<string> = new Set([
  'INBOX',
  'STARRED',
  'UNREAD',
  'IMPORTANT',
  'SENT',
  'DRAFT',
  'CHAT',
  'CATEGORY_PERSONAL',
  'CATEGORY_SOCIAL',
  'CATEGORY_PROMOTIONS',
  'CATEGORY_UPDATES',
  'CATEGORY_FORUMS',
]);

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

/** The label argument of a label write, or the denial. */
export function requireWritableLabel(
  args: Readonly<Record<string, unknown>>,
): string | { denied: string } {
  const label = requireArg(args, 'label', labelRef);
  if (typeof label !== 'string') return label;
  if (DELETING_LABELS.has(label.toUpperCase())) {
    return { denied: `label: '${label.toUpperCase()}' deletes mail ; this is not a label write.` };
  }
  return label;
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

/**
 * The sensitive labels a search may return. The labels of a thread are
 * unknown before the fetch, so each declared label is read unless the query
 * proves otherwise : a pure conjunction carrying `-label:<name>` for it and
 * no positive `label:` clause on it or under it.
 */
export function sensitiveLabelsReadBySearch(parsed: QParsed, md: GmailMailboxMetadata): string[] {
  return md.sensitive_labels.filter((sensitive) => {
    if (parsed.hasDisjunction) return true;
    if (parsed.labels.some((l) => isLabelOrNested(l, sensitive))) return true;
    return !parsed.negatedLabels.some((l) => labelKey(l) === labelKey(sensitive));
  });
}

// ─── Resource selection ────────────────────────────────────────────────────

/**
 * The single mailbox of the mission. No tool argument selects a mailbox, so
 * two or more gmail resources are ambiguous and denied (multi-account is a
 * later decision).
 */
export function selectMailbox(resources: readonly Resource[]): Resource | { denied: string } {
  // SDK 6: the correspondents discovery lists ('self') and the host knows are no mailbox.
  const mailboxes = resources.filter(
    (r) => r.service === SERVICE_ID && (r.type === undefined || r.type === MAILBOX_TYPE),
  );
  if (mailboxes.length === 0) return { denied: 'no gmail mailbox is a resource of this mission.' };
  if (mailboxes.length > 1) {
    return { denied: 'ambiguous gmail target: this mission has several mailboxes.' };
  }
  return mailboxes[0]!;
}

/**
 * Why a call on a stale mailbox is refused, or `null`: the account now signs in as another
 * address (its public field `email`) than the mailbox the mission holds, so the next discovery
 * stales that mailbox. Its slices name no mailbox: decided at the classifier, the call never
 * falls to the root (`singleResource` routing holds only while the account has one live
 * mailbox; P715 §4). `execute` refuses the same mismatch against the credential.
 */
export function staleMailboxDenial(
  mailbox: Resource,
  account: Pick<ClassifyAccount, 'fields'> | undefined,
): string | null {
  const signIn = account?.fields[GMAIL_FIELDS.email];
  if (signIn === undefined || signIn.trim() === '') return null;
  const address = parseBareAddress(signIn)?.address ?? null;
  if (address !== null && address === mailbox.ref.toLowerCase()) return null;
  return `mailbox '${mailbox.ref}' is stale: this account now signs in as '${signIn.trim()}'. Refresh the account, then pick its mailbox again.`;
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
