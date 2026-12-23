/**
 * Arguments of the `resend` service: the one reader, `readResendCall`, that `parts` and
 * `execute` share.
 *
 * Spec : docs/spec/resend.md §4, §7, §10 ; docs/spec/gateway-risk-model.md §3, §7 ;
 *        docs/spec/vaubaan-gateway.md §10 ("a classification error is a security hole").
 *
 * Pure : no IO, no credential, no `Date`. What is decided must be what is sent: every
 * refusal of a call is here, so a call `parts` declines is one `execute` never sends.
 *
 *   - a send's `from` is on a sending domain of the account, its recipients parse ;
 *   - a batch holds 1 to 100 email objects, each read as a send ;
 *   - attachments (a non-array value included) and scheduling are out of scope (spec §10) ;
 *   - custom headers cannot rewrite the envelope : a flat object of plain header names and
 *     single-line string values, no recipient or sender field (`ENVELOPE_HEADERS`) ;
 *   - a broadcast create or update stays a draft (no `send`, whatever its value) ;
 *   - every identifier goes through its grammar (`resources.ts`), never escaped ;
 *   - a listing (`list_domains`, `describe_zones`, `list_segments`, `list_broadcasts`) names
 *     no resource : it answers the mission's items only, and its one part is on the account ;
 *   - every broadcast call names its segment ; `execute` checks upstream that the broadcast
 *     belongs to it before acting.
 *
 * Fields the reader does not read never reach Resend : `execute` forwards the declared
 * fields of each tool only.
 */

import type { Denial, Resource } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import {
  contactSelector,
  pathIdent,
  resolveDomain,
  resolveDomainArg,
  resolveSegmentArg,
} from './resources.ts';
import { collectRecipients, parseAddress, type EmailAddress } from './zones.ts';

/** Resend accepts at most 100 emails per batch call ; a larger batch is refused here, before the service. */
export const BATCH_MAX_EMAILS = 100;

/** Refusal of a missing or malformed `id`, shared with `execute`. */
export const MALFORMED_ID = 'id: missing or malformed identifier';
/** Refusal of a missing or malformed contact selector, shared with `execute`. */
export const MALFORMED_CONTACT = 'id: missing or malformed contact id or email';

/**
 * Header names that decide who receives the email or who it claims to come
 * from. The parts of a send are computed from `from`, `to`, `cc` and `bcc` ; a
 * custom header carrying one of these would add a recipient, or move the
 * sender off the mission's domain, behind the reader's back.
 */
export const ENVELOPE_HEADERS: ReadonlySet<string> = new Set([
  'to',
  'cc',
  'bcc',
  'from',
  'sender',
  'reply-to',
  'return-path',
  'resent-to',
  'resent-cc',
  'resent-bcc',
  'resent-from',
  'resent-sender',
]);

/** RFC 5322 header field name (a `token`) : no space, no colon, no control character. */
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

type Args = Readonly<Record<string, unknown>>;

/** One email of a send : the sending-domain resource of its `from`, its recipients. */
export interface ResendSend {
  readonly domain: Resource;
  readonly recipients: readonly EmailAddress[];
}

type T = typeof TOOL;

/** A call whose arguments `readResendCall` checked, each resource resolved on the account. */
export type ResendCall =
  | { readonly tool: T['getEmail']; readonly id: string }
  | {
      readonly tool:
        T['listDomains'] | T['describeZones'] | T['listSegments'] | T['listBroadcasts'];
    }
  | {
      readonly tool: T['getDomain'] | T['updateDomain'] | T['deleteDomain'] | T['verifyDomain'];
      readonly domain: Resource;
    }
  | { readonly tool: T['getSegment'] | T['deleteSegment']; readonly segment: Resource }
  | { readonly tool: T['listContacts'] | T['createContact']; readonly segment: Resource | null }
  | {
      readonly tool: T['getContact'] | T['updateContact'] | T['deleteContact'];
    }
  | {
      readonly tool: T['addContactToSegment'] | T['removeContactFromSegment'];
      readonly segment: Resource;
    }
  | { readonly tool: T['createDomain'] | T['createSegment']; readonly name: string }
  | { readonly tool: T['sendEmail']; readonly send: ResendSend }
  | { readonly tool: T['sendBatchEmails']; readonly sends: readonly ResendSend[] }
  | { readonly tool: T['createBroadcast']; readonly segment: Resource; readonly from: Resource }
  | {
      readonly tool: T['updateBroadcast'];
      readonly segment: Resource;
      readonly id: string;
      readonly from: Resource | null;
    }
  | {
      readonly tool: T['getBroadcast'] | T['deleteBroadcast'];
      readonly segment: Resource;
      readonly id: string;
    }
  | {
      readonly tool: T['sendBroadcast'];
      readonly segment: Resource;
      readonly id: string;
      readonly sender: Resource;
    };

/** Anything but an absent field or an empty list : a non-array value is unreadable, not absent. */
function hasAttachments(args: Args): boolean {
  const value = args.attachments;
  if (value === undefined) return false;
  return !(Array.isArray(value) && value.length === 0);
}

/** `headers` must be a flat object of plain header names and single-line string values. */
function refuseHeaders(headers: unknown, where: string): Denial | null {
  if (headers === undefined) return null;
  if (typeof headers !== 'object' || headers === null || Array.isArray(headers)) {
    return { denied: `${where}headers: expected an object of header names and string values` };
  }
  for (const [key, value] of Object.entries(headers)) {
    if (!HEADER_NAME.test(key)) return { denied: `${where}headers: malformed header name` };
    if (ENVELOPE_HEADERS.has(key.toLowerCase())) {
      return {
        denied: `${where}headers: '${key}' is an envelope header — use the from, to, cc, bcc and reply_to fields`,
      };
    }
    if (typeof value !== 'string' || /[\r\n]/.test(value)) {
      return { denied: `${where}headers: '${key}' must be a single-line string` };
    }
  }
  return null;
}

/** The v1 refusals shared by single and batch sends. */
function refuseOutOfScope(args: Args, where = ''): Denial | null {
  if (hasAttachments(args)) return { denied: `${where}attachments: not supported in v1` };
  if (args.scheduled_at !== undefined) {
    return { denied: `${where}scheduled_at: scheduling is not supported in v1` };
  }
  return refuseHeaders(args.headers, where);
}

/** One email payload : out-of-scope fields, from on a sending domain, parseable recipients. */
function readSend(args: Args, resources: readonly Resource[], where = ''): ResendSend | Denial {
  const refused = refuseOutOfScope(args, where);
  if (refused) return refused;
  const from = parseAddress(args.from);
  if (!from) return { denied: `${where}from: missing or malformed address` };
  const target = resolveDomain(from.domain, resources);
  if ('denied' in target) return { ...target, denied: `${where}from: ${target.denied}` };
  const collected = collectRecipients(args);
  if ('denied' in collected) return { denied: `${where}${collected.denied}` };
  if (collected.recipients.length === 0) {
    return { denied: `${where}to: at least one recipient is required` };
  }
  return { domain: target.resource, recipients: collected.recipients };
}

/** A batch : 1 to 100 email objects, each read as a send. */
function readBatch(args: Args, resources: readonly Resource[]): ResendSend[] | Denial {
  const emails = args.emails;
  if (!Array.isArray(emails) || emails.length === 0) {
    return { denied: 'emails: a non-empty list of emails is required' };
  }
  if (emails.length > BATCH_MAX_EMAILS) {
    return { denied: `emails: Resend accepts at most ${BATCH_MAX_EMAILS} emails per batch` };
  }
  const sends: ResendSend[] = [];
  for (const [index, email] of emails.entries()) {
    if (typeof email !== 'object' || email === null || Array.isArray(email)) {
      return { denied: `emails[${index}]: expected an email object` };
    }
    const send = readSend(email as Args, resources, `emails[${index}].`);
    if ('denied' in send) return send;
    sends.push(send);
  }
  return sends;
}

/** The `from` of a broadcast (when given) must be on a sending domain of the account. */
function readBroadcastFrom(args: Args, resources: readonly Resource[]): Resource | null | Denial {
  if (args.from === undefined) return null;
  const from = parseAddress(args.from);
  if (!from) return { denied: 'from: malformed address' };
  const target = resolveDomain(from.domain, resources);
  return 'denied' in target ? { ...target, denied: `from: ${target.denied}` } : target.resource;
}

/** A broadcast create or update must stay a draft : no `send` (whatever its value), no schedule. */
function refuseBroadcastDispatch(args: Args): Denial | null {
  if (args.send !== undefined) {
    return { denied: `send: a broadcast is sent with ${TOOL.sendBroadcast}, not at creation` };
  }
  if (args.scheduled_at !== undefined) {
    return { denied: 'scheduled_at: scheduling is not supported in v1' };
  }
  return null;
}

/** The required `id` (uuid-like ids, a segment of the request path). */
function readId(args: Args): string | Denial {
  return pathIdent(args.id) ?? { denied: MALFORMED_ID };
}

/** A contact selector : an id or an email address ; the refusal of anything else. */
function readContact(args: Args): Denial | null {
  return contactSelector(args.id) === null ? { denied: MALFORMED_CONTACT } : null;
}

/** The segment and the broadcast `id` of a broadcast call, in that order. */
function readBroadcast(
  args: Args,
  resources: readonly Resource[],
): { readonly segment: Resource; readonly id: string } | Denial {
  const seg = resolveSegmentArg(args.segment_id, resources);
  if ('denied' in seg) return seg;
  const id = readId(args);
  return typeof id === 'string' ? { segment: seg.resource, id } : id;
}

const isDenial = (value: unknown): value is Denial =>
  typeof value === 'object' && value !== null && 'denied' in value;

/**
 * Read the arguments of one tool call against the account's resources. Returns the call with
 * every identifier checked by its grammar and every resource resolved, or the refusal (with
 * the unknown value it names, for a resolver's). `parts` and `execute` start here.
 */
export function readResendCall(
  tool: string,
  args: Args,
  resources: readonly Resource[],
): ResendCall | Denial {
  switch (tool) {
    case TOOL.getEmail: {
      const id = readId(args);
      return isDenial(id) ? id : { tool, id };
    }
    case TOOL.listDomains:
    case TOOL.describeZones:
    case TOOL.listSegments:
    case TOOL.listBroadcasts:
      return { tool };
    case TOOL.getDomain:
    case TOOL.updateDomain:
    case TOOL.deleteDomain:
    case TOOL.verifyDomain: {
      const target = resolveDomainArg(args.domain, resources);
      return 'denied' in target ? target : { tool, domain: target.resource };
    }
    case TOOL.getSegment:
    case TOOL.deleteSegment: {
      const seg = resolveSegmentArg(args.segment_id, resources);
      return 'denied' in seg ? seg : { tool, segment: seg.resource };
    }
    case TOOL.listContacts:
    case TOOL.createContact: {
      if (tool === TOOL.createContact && !parseAddress(args.email)) {
        return { denied: 'email: missing or malformed address' };
      }
      if (args.segment_id === undefined) return { tool, segment: null };
      const seg = resolveSegmentArg(args.segment_id, resources);
      return 'denied' in seg ? seg : { tool, segment: seg.resource };
    }
    case TOOL.getContact:
    case TOOL.updateContact:
    case TOOL.deleteContact: {
      return readContact(args) ?? { tool };
    }
    case TOOL.addContactToSegment:
    case TOOL.removeContactFromSegment: {
      const seg = resolveSegmentArg(args.segment_id, resources);
      if ('denied' in seg) return seg;
      return readContact(args) ?? { tool, segment: seg.resource };
    }
    case TOOL.createDomain:
    case TOOL.createSegment: {
      if (typeof args.name !== 'string' || args.name.length === 0) {
        const what = tool === TOOL.createDomain ? 'domain' : 'segment';
        return { denied: `name: missing ${what} name` };
      }
      return { tool, name: args.name };
    }
    case TOOL.sendEmail: {
      const send = readSend(args, resources);
      return 'denied' in send ? send : { tool, send };
    }
    case TOOL.sendBatchEmails: {
      const sends = readBatch(args, resources);
      return isDenial(sends) ? sends : { tool, sends };
    }
    case TOOL.getBroadcast:
    case TOOL.deleteBroadcast: {
      const read = readBroadcast(args, resources);
      return 'denied' in read ? read : { tool, ...read };
    }
    case TOOL.createBroadcast: {
      const seg = resolveSegmentArg(args.segment_id, resources);
      if ('denied' in seg) return seg;
      const dispatch = refuseBroadcastDispatch(args);
      if (dispatch) return dispatch;
      const from = readBroadcastFrom(args, resources);
      if (from === null) return { denied: 'from: missing or malformed address' };
      return isDenial(from) ? from : { tool, segment: seg.resource, from };
    }
    case TOOL.updateBroadcast: {
      const dispatch = refuseBroadcastDispatch(args);
      if (dispatch) return dispatch;
      const from = readBroadcastFrom(args, resources);
      if (isDenial(from)) return from;
      const read = readBroadcast(args, resources);
      return 'denied' in read ? read : { tool, ...read, from };
    }
    case TOOL.sendBroadcast: {
      if (args.scheduled_at !== undefined) {
        return { denied: 'scheduled_at: scheduling is not supported in v1' };
      }
      const read = readBroadcast(args, resources);
      if ('denied' in read) return read;
      // The domain it sends from, which `execute` checks against the broadcast it reads.
      const sender = resolveDomainArg(args.sender_domain, resources);
      if ('denied' in sender) return { ...sender, denied: `sender_domain: ${sender.denied}` };
      return { tool, ...read, sender: sender.resource };
    }
    default:
      return { denied: `unknown resend tool '${tool}'.` };
  }
}
