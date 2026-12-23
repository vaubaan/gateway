/**
 * Arguments of the `gmail` service: the mailbox metadata reader, the identifier and label
 * grammars, the label-write guards and the mailbox selection, that `parts` (SDK 6), `execute`
 * and the 5.x `classify` share.
 *
 * Spec : docs/spec/gateway-risk-model.md §3, §4.4, §7 ; docs/spec/vaubaan-gateway.md §10
 *        ("a classification error is a security hole").
 * Handbook : docs/handbook/services/gmail.md.
 *
 * Pure : no IO, no credential, no `Date`. What it cannot read refuses the call, never less.
 */

import {
  type AccountSettingValues,
  type ClassifyAccount,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { parseBareAddress } from './address.ts';
import { GMAIL_FIELDS } from './credential.ts';
import { type QParsed } from './q-parser.ts';
import { sensitiveLabelsOfAccount } from './settings.ts';
import { MAILBOX_TYPE, SERVICE_ID } from './identity.ts';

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
