/**
 * How the `resend` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §2.1 (a bulk action on the parent), §3, §7.5
 *            (correspondents), §10 (a call counts once per label and action).
 * Handbook : docs/handbook/services/resend.md.
 *
 * Pure: no IO, no credential. The call is read once, by `readResendCall` (`call.ts`), the
 * reader `execute` sends through, and its refusals stand (attachments, scheduling, envelope
 * headers, a `from` on no domain of the mission, a malformed address or id, an empty batch or
 * one of more than 100 emails): `parts` declines what it refuses.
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

import { readResendCall, type ResendSend } from './call.ts';
import {
  ACCOUNT_TYPE,
  RECIPIENT_TYPE,
  SEGMENT_TYPE,
  SENDING_DOMAIN_TYPE,
  SERVICE_ID,
  TOOL,
} from './identity.ts';
import { resendResourceTypes } from './resource-types.ts';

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
function emailParts(send: ResendSend): Outcome {
  const ref = send.domain.ref;
  const to = correspondentParts(
    RECIPIENT_TYPE,
    ACTION.sendTo,
    send.recipients.map((r) => r.address),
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

function batchParts(sends: readonly ResendSend[]): Outcome {
  const parts: Part[] = [];
  for (const send of sends) {
    const one = emailParts(send);
    if ('declined' in one) return one;
    parts.push(...one.parts);
  }
  const domains = sends.map((send) => onDomain(send.domain.ref, ACTION.sendBatch));
  return { parts: distinct([...parts, ...domains]) };
}

/** A broadcast draft: its segment, and broadcast-from on its `from`'s domain when it names one. */
function draftParts(segment: Resource, from: Resource | null): Outcome {
  const onSeg = onSegment(segment.ref, ACTION.broadcastDraft);
  return { parts: from === null ? [onSeg] : [onSeg, onDomain(from.ref, ACTION.broadcastFrom)] };
}

function onRoot(
  resources: readonly Resource[],
  action: string,
  creates?: { readonly type: string; readonly name: string },
): PartsOutcome {
  const root = rootResourceOf(resources, resendResourceTypes);
  if (!root) return { declined: ROOT_UNKNOWN };
  const parts = [{ type: ACCOUNT_TYPE, resource: root.ref, action }];
  if (creates === undefined) return { parts };
  return { parts, creates: { type: creates.type, parent: root.ref, name: creates.name.trim() } };
}

/**
 * The parts of a call. The call is read once, by `readResendCall` (`call.ts`), the reader
 * `execute` sends through: what it refuses is declined here, with the unknown value it names.
 */
export function partsOfResend(
  tool: string,
  args: Args,
  resources: readonly Resource[],
): PartsOutcome {
  const call = readResendCall(tool, args, resources);
  if ('denied' in call) return declinedOf(call);
  switch (call.tool) {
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
      return call.segment === null
        ? onRoot(resources, ACTION.readContacts)
        : { parts: [onSegment(call.segment.ref, ACTION.readSegments)] };
    case TOOL.updateContact:
    case TOOL.deleteContact:
      return onRoot(resources, ACTION.contactWrite);
    case TOOL.createContact: {
      const account = onRoot(resources, ACTION.contactWrite);
      if ('declined' in account || call.segment === null) return account;
      return {
        parts: [...account.parts, onSegment(call.segment.ref, ACTION.segmentMemberWrite)],
      };
    }
    case TOOL.createDomain:
      return onRoot(resources, ACTION.domainCreate, {
        type: SENDING_DOMAIN_TYPE,
        name: call.name.toLowerCase(),
      });
    case TOOL.createSegment:
      return onRoot(resources, ACTION.segmentCreate, { type: SEGMENT_TYPE, name: call.name });
    case TOOL.getDomain:
      return { parts: [onDomain(call.domain.ref, ACTION.readDomains)] };
    case TOOL.updateDomain:
    case TOOL.deleteDomain:
      return { parts: [onDomain(call.domain.ref, ACTION.domainWrite)] };
    case TOOL.verifyDomain:
      return { parts: [onDomain(call.domain.ref, ACTION.domainVerify)] };
    case TOOL.sendEmail:
      return emailParts(call.send);
    case TOOL.sendBatchEmails:
      return batchParts(call.sends);
    case TOOL.getSegment:
      return { parts: [onSegment(call.segment.ref, ACTION.readSegments)] };
    case TOOL.deleteSegment:
      return { parts: [onSegment(call.segment.ref, ACTION.segmentWrite)] };
    case TOOL.addContactToSegment:
    case TOOL.removeContactFromSegment:
      return { parts: [onSegment(call.segment.ref, ACTION.segmentMemberWrite)] };
    case TOOL.getBroadcast:
      return { parts: [onSegment(call.segment.ref, ACTION.readBroadcasts)] };
    case TOOL.createBroadcast:
    case TOOL.updateBroadcast:
      return draftParts(call.segment, call.from);
    case TOOL.sendBroadcast:
      return {
        parts: [
          onSegment(call.segment.ref, ACTION.broadcastSend),
          onDomain(call.sender.ref, ACTION.broadcastFrom),
        ],
      };
    case TOOL.deleteBroadcast:
      return { parts: [onSegment(call.segment.ref, ACTION.broadcastDelete)] };
    default:
      // The reader refused every other tool: kept for the compiler, which cannot prove the
      // switch exhaustive (the tool names are typed by their suffix only).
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
