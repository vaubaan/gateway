/**
 * How the `resend` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §2.1 (a bulk action on the parent), §3, §7.5
 *            (correspondents), §10 (a call counts once per label and action).
 * Handbook : docs/handbook/services/resend.md.
 *
 * Pure: no IO, no credential. The 5.x classifier reads the arguments first and its refusals
 * stand (attachments, scheduling, envelope headers, a `from` on no domain of the mission, a
 * malformed address or id, more than 100 emails in a batch): `parts` declines what it denies.
 *
 *   a send          send-from on the domain of its `from`, send-to on each distinct
 *                   recipient of to + cc + bcc (the recipient's ref qualified by that domain)
 *   a batch         the same per email, deduplicated, and send-batch on each sending domain
 *   a broadcast     its action on the segment, and broadcast-from on the domain it sends from:
 *                   the draft's `from`, the send's required `sender_domain`
 *   everything else one part on the account, the domain or the segment it names
 *
 * send-from never goes without send-to: a call that names no recipient never sends from a
 * domain under it (lot 7, `most_permissive` in migration 0083's frozen inputs).
 */

import {
  ROOT_UNKNOWN,
  correspondentParts,
  declinedOf,
  rootResourceOf,
  type Part,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { classifyResend } from './classify.ts';
import {
  ACCOUNT_TYPE,
  RECIPIENT_TYPE,
  SEGMENT_TYPE,
  SENDING_DOMAIN_TYPE,
  SERVICE_ID,
  TOOL,
} from './identity.ts';
import { domainName, resolveDomain, resolveDomainArg, resolveSegmentArg } from './resources.ts';
import { resendResourceTypes } from './resource-types.ts';
import { collectRecipients, parseAddress } from './zones.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readEmailStatus: a('read-email-status'),
  listDomains: a('list-domains'),
  listSegments: a('list-segments'),
  listBroadcasts: a('list-broadcasts'),
  readContacts: a('read-contacts'),
  contactWrite: a('contact-write'),
  segmentCreate: a('segment-create'),
  domainCreate: a('domain-create'),
  readDomains: a('read-domains'),
  sendFrom: a('send-from'),
  sendBatch: a('send-batch'),
  broadcastFrom: a('broadcast-from'),
  domainWrite: a('domain-write'),
  domainVerify: a('domain-verify'),
  sendTo: a('send-to'),
  readSegments: a('read-segments'),
  readBroadcasts: a('read-broadcasts'),
  segmentWrite: a('segment-write'),
  segmentMemberWrite: a('segment-member-write'),
  broadcastDraft: a('broadcast-draft'),
  broadcastSend: a('broadcast-send'),
  broadcastDelete: a('broadcast-delete'),
} as const;

/** The refusal of a broadcast send whose sending domain is missing or outside the mission. */
export const SENDER_DOMAIN_REQUIRED =
  'sender_domain: required — the sending domain of the broadcast, as listed in the mission';

type Args = Readonly<Record<string, unknown>>;
type Outcome = { readonly parts: Part[] } | { readonly declined: string };

const onDomain = (ref: string, action: string): Part => ({
  type: SENDING_DOMAIN_TYPE,
  resource: ref,
  action,
});
const onSegment = (ref: string, action: string): Part => ({
  type: SEGMENT_TYPE,
  resource: ref,
  action,
});

/** The parts of one email: send-from on its domain, send-to on each distinct recipient. */
function emailParts(email: Args, resources: readonly Resource[]): Outcome {
  const from = parseAddress(email.from);
  const domain = from === null ? null : resolveDomain(from.domain, resources);
  const recipients = collectRecipients(email);
  // The classifier refused all of these before: a second guard, never a widening.
  if (domain === null || 'denied' in domain || 'denied' in recipients) {
    return { declined: 'from or recipients: unreadable' };
  }
  const ref = domain.resource.ref;
  const to = correspondentParts(
    RECIPIENT_TYPE,
    ACTION.sendTo,
    recipients.recipients.map((r) => r.address),
    ref,
  );
  if ('declined' in to) return { declined: to.declined };
  return { parts: [onDomain(ref, ACTION.sendFrom), ...to.parts] };
}

/** One part per distinct (type, resource, action), in first-seen order. */
function distinct(parts: readonly Part[]): Part[] {
  const seen = new Set<string>();
  return parts.filter((part) => {
    const key = `${part.type}\u0000${part.resource}\u0000${part.action}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function batchParts(args: Args, resources: readonly Resource[]): Outcome {
  const emails = Array.isArray(args.emails) ? (args.emails as Args[]) : [];
  const parts: Part[] = [];
  const domains: string[] = [];
  for (const email of emails) {
    const one = emailParts(email, resources);
    if ('declined' in one) return one;
    parts.push(...one.parts);
    domains.push(one.parts[0]!.resource);
  }
  return { parts: distinct([...parts, ...domains.map((d) => onDomain(d, ACTION.sendBatch))]) };
}

/** The segment a broadcast call names, with `action` on it; the classifier checked it. */
function segmentPart(args: Args, resources: readonly Resource[], action: string): Part | null {
  const seg = resolveSegmentArg(args.segment_id, resources);
  return 'denied' in seg ? null : onSegment(seg.resource.ref, action);
}

/** A broadcast draft: its segment, and broadcast-from on its `from`'s domain when it names one. */
function draftParts(args: Args, resources: readonly Resource[]): Outcome {
  const segment = segmentPart(args, resources, ACTION.broadcastDraft);
  if (segment === null) return { declined: 'segment_id: unreadable' };
  if (args.from === undefined) return { parts: [segment] };
  const from = parseAddress(args.from);
  const domain = from === null ? null : resolveDomain(from.domain, resources);
  if (domain === null || 'denied' in domain) return { declined: 'from: unreadable' };
  return { parts: [segment, onDomain(domain.resource.ref, ACTION.broadcastFrom)] };
}

/** A broadcast send: its segment, and broadcast-from on the required `sender_domain`. */
function broadcastSendParts(args: Args, resources: readonly Resource[]): PartsOutcome {
  const segment = segmentPart(args, resources, ACTION.broadcastSend);
  if (segment === null) return { declined: 'segment_id: unreadable' };
  if (domainName(args.sender_domain) === null) return { declined: SENDER_DOMAIN_REQUIRED };
  const domain = resolveDomainArg(args.sender_domain, resources);
  if ('denied' in domain)
    return declinedOf({ ...domain, denied: `sender_domain: ${domain.denied}` });
  return { parts: [segment, onDomain(domain.resource.ref, ACTION.broadcastFrom)] };
}

function onRoot(
  resources: readonly Resource[],
  action: string,
  creates?: { readonly type: string; readonly name: unknown },
): PartsOutcome {
  const root = rootResourceOf(resources, resendResourceTypes);
  if (!root) return { declined: ROOT_UNKNOWN };
  const parts = [{ type: ACCOUNT_TYPE, resource: root.ref, action }];
  if (creates === undefined) return { parts };
  const name = typeof creates.name === 'string' ? creates.name.trim() : '';
  return { parts, creates: { type: creates.type, parent: root.ref, name } };
}

function onNamedDomain(args: Args, resources: readonly Resource[], action: string): PartsOutcome {
  const domain = resolveDomainArg(args.domain, resources);
  return 'denied' in domain
    ? declinedOf(domain)
    : { parts: [onDomain(domain.resource.ref, action)] };
}

function onNamedSegment(args: Args, resources: readonly Resource[], action: string): Outcome {
  const segment = segmentPart(args, resources, action);
  return segment === null ? { declined: 'segment_id: unreadable' } : { parts: [segment] };
}

export function partsOfResend(
  tool: string,
  args: Args,
  resources: readonly Resource[],
): PartsOutcome {
  const read = classifyResend(tool, args, resources);
  // The classifier returns a resolver's refusal whole, its unknown value with it.
  if ('denied' in read) return declinedOf(read);
  switch (tool) {
    case TOOL.getEmail:
      return onRoot(resources, ACTION.readEmailStatus);
    case TOOL.listDomains:
    case TOOL.describeZones:
      return onRoot(resources, ACTION.listDomains);
    case TOOL.listSegments:
      return onRoot(resources, ACTION.listSegments);
    case TOOL.listBroadcasts:
      return onRoot(resources, ACTION.listBroadcasts);
    case TOOL.getContact:
      return onRoot(resources, ACTION.readContacts);
    case TOOL.listContacts:
      return args.segment_id === undefined
        ? onRoot(resources, ACTION.readContacts)
        : onNamedSegment(args, resources, ACTION.readSegments);
    case TOOL.updateContact:
    case TOOL.deleteContact:
      return onRoot(resources, ACTION.contactWrite);
    case TOOL.createContact: {
      const account = onRoot(resources, ACTION.contactWrite);
      if ('declined' in account || args.segment_id === undefined) return account;
      const member = segmentPart(args, resources, ACTION.segmentMemberWrite);
      return member === null
        ? { declined: 'segment_id: unreadable' }
        : { parts: [...account.parts, member] };
    }
    case TOOL.createDomain:
      return onRoot(resources, ACTION.domainCreate, {
        type: SENDING_DOMAIN_TYPE,
        name: typeof args.name === 'string' ? args.name.toLowerCase() : '',
      });
    case TOOL.createSegment:
      return onRoot(resources, ACTION.segmentCreate, { type: SEGMENT_TYPE, name: args.name });
    case TOOL.getDomain:
      return onNamedDomain(args, resources, ACTION.readDomains);
    case TOOL.updateDomain:
    case TOOL.deleteDomain:
      return onNamedDomain(args, resources, ACTION.domainWrite);
    case TOOL.verifyDomain:
      return onNamedDomain(args, resources, ACTION.domainVerify);
    case TOOL.sendEmail:
      return emailParts(args, resources);
    case TOOL.sendBatchEmails:
      return batchParts(args, resources);
    case TOOL.getSegment:
      return onNamedSegment(args, resources, ACTION.readSegments);
    case TOOL.deleteSegment:
      return onNamedSegment(args, resources, ACTION.segmentWrite);
    case TOOL.addContactToSegment:
    case TOOL.removeContactFromSegment:
      return onNamedSegment(args, resources, ACTION.segmentMemberWrite);
    case TOOL.getBroadcast:
      return onNamedSegment(args, resources, ACTION.readBroadcasts);
    case TOOL.createBroadcast:
    case TOOL.updateBroadcast:
      return draftParts(args, resources);
    case TOOL.sendBroadcast:
      return broadcastSendParts(args, resources);
    case TOOL.deleteBroadcast:
      return onNamedSegment(args, resources, ACTION.broadcastDelete);
    default:
      return { declined: `unknown resend tool '${tool}'.` };
  }
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const resendToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.getEmail]: [ACTION.readEmailStatus],
  [TOOL.listDomains]: [ACTION.listDomains],
  [TOOL.describeZones]: [ACTION.listDomains],
  [TOOL.getDomain]: [ACTION.readDomains],
  [TOOL.listSegments]: [ACTION.listSegments],
  [TOOL.getSegment]: [ACTION.readSegments],
  [TOOL.listContacts]: [ACTION.readContacts, ACTION.readSegments],
  [TOOL.getContact]: [ACTION.readContacts],
  [TOOL.listBroadcasts]: [ACTION.listBroadcasts],
  [TOOL.getBroadcast]: [ACTION.readBroadcasts],
  [TOOL.sendEmail]: [ACTION.sendFrom, ACTION.sendTo],
  [TOOL.sendBatchEmails]: [ACTION.sendFrom, ACTION.sendTo, ACTION.sendBatch],
  [TOOL.createDomain]: [ACTION.domainCreate],
  [TOOL.updateDomain]: [ACTION.domainWrite],
  [TOOL.deleteDomain]: [ACTION.domainWrite],
  [TOOL.verifyDomain]: [ACTION.domainVerify],
  [TOOL.createSegment]: [ACTION.segmentCreate],
  [TOOL.deleteSegment]: [ACTION.segmentWrite],
  [TOOL.createContact]: [ACTION.contactWrite, ACTION.segmentMemberWrite],
  [TOOL.updateContact]: [ACTION.contactWrite],
  [TOOL.deleteContact]: [ACTION.contactWrite],
  [TOOL.addContactToSegment]: [ACTION.segmentMemberWrite],
  [TOOL.removeContactFromSegment]: [ACTION.segmentMemberWrite],
  [TOOL.createBroadcast]: [ACTION.broadcastDraft, ACTION.broadcastFrom],
  [TOOL.updateBroadcast]: [ACTION.broadcastDraft, ACTION.broadcastFrom],
  [TOOL.sendBroadcast]: [ACTION.broadcastSend, ACTION.broadcastFrom],
  [TOOL.deleteBroadcast]: [ACTION.broadcastDelete],
};
