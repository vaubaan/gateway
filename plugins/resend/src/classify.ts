/**
 * Classifier of the `resend` service : `(tool, args, resources) → slices`.
 *
 * Spec : docs/spec/resend.md §4, §7 ; docs/spec/gateway-risk-model.md §3, §7 ;
 *        docs/spec/vaubaan-gateway.md §10 ("a classification error is a security hole").
 *
 * Pure : no IO, no credential, no `Date`. Slices are rooted at the mission
 * resources, so a call reaches the domain or segment it names :
 *
 *   single send                domain[<from domain>].to-zone[Z].W
 *   batch send                 the same per from domain + .recipient-count[batch].W
 *   domain tools               domain[<ref>]…
 *   segment / broadcast tools  segment[<segment_id>]…
 *   contacts, sent emails      contact[…] / email[…] (root, the Resend account)
 *   listings                   domains / segments / broadcasts (root leaves)
 *
 * Resend-specific rules :
 *
 *   1. **The from domain is the resource.** A send whose `from` is not on a
 *      sending domain of the mission is `denied` — never widened.
 *   2. **Zone = worst recipient** of to + cc + bcc against the domain
 *      resource's zone lists (`zones.ts`) ; a malformed address is `denied`.
 *   3. **Batch** : one zone slice per sending domain of the batch plus the
 *      `recipient-count[batch]` marker ; more than 100 emails is `denied`.
 *      A single send emits no count marker : the catalog names a risk for
 *      the batch only, and a slice no named risk matches would touch the
 *      fallback on every send.
 *   4. **Attachments and scheduling are out of scope** (spec §10) : any
 *      `attachments` (a non-array value included), any `scheduled_at`, and
 *      any `send` on a broadcast creation or update — `send: false` as well
 *      as `send: true` — is `denied`, so the broadcast-send gate cannot be
 *      bypassed from a draft and no argument is accepted that does nothing.
 *   5. **Every broadcast call names its segment** ; `execute` checks upstream
 *      that the broadcast belongs to it before acting.
 *   6. **Custom headers cannot rewrite the envelope** : a `headers` key that
 *      names a recipient or sender field (`ENVELOPE_HEADERS`), a malformed
 *      header name or a non-string / multi-line value is `denied` — the zone
 *      was computed from `from`, `to`, `cc` and `bcc` alone.
 *   7. **A listing names no resource** (SDK 5.0) : `list_domains`, `describe_zones`,
 *      `list_segments` and `list_broadcasts` answer the mission's items only, and emit one
 *      root leaf each, so they are decided at root, never on a domain's or segment's label.
 *
 * The classifier states what a call does ; whether that is acceptable *here*
 * is the mission's decision. An `external-unbounded` send is classified as
 * such on every domain, and the mission accepts it, or not, per label or
 * domain it holds : the refusal reaches the audit log with the risk id.
 *
 * Every refusal is the reader's (`readResendCall`, `call.ts`), the one `parts` and `execute`
 * read the call through ; this module only turns the call it reads into slices.
 *
 * Identifiers from the arguments go through one grammar per kind
 * (`resources.ts` : `pathIdent` for an id, `contactSelector` for a contact id
 * or address, `domainName` for a domain) before they are embedded — the
 * functions `execute` builds its request path from ; a contact looked up by
 * email address is the glob `*` (an unknown member — same risk, less
 * precision), anything else malformed is `denied`, never escaped.
 * Fields the classifier does not read never reach Resend : `execute` forwards
 * the declared fields of each tool only.
 */

import type { ClassifyOutcome, Resource, Slice, SliceSegment } from '@vaubaan/plugin-sdk';

import { readResendCall, type ResendSend } from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { zoneConfigOf } from './resources.ts';
import { worstZone, type EmailAddress } from './zones.ts';

function slice(action: 'R' | 'W', segments: readonly SliceSegment[]): Slice {
  return { service: SERVICE_ID, path: segments, action };
}
function name(value: string): SliceSegment {
  return { kind: 'name', value };
}
function ident(value: string): SliceSegment {
  return { kind: 'ident', value };
}
const ANY: SliceSegment = { kind: 'ident', value: '*' };

const domainRoot = (domain: Resource) => [name('domain'), ident(domain.ref)];
const segmentRoot = (segment: Resource) => [name('segment'), ident(segment.ref)];

/** `segment[S].broadcast[B](.<leaf>)?.<action>`. */
function broadcastSlice(
  action: 'R' | 'W',
  segment: Resource,
  id: string,
  leaf?: 'send' | 'delete',
): ClassifyOutcome {
  const path = [...segmentRoot(segment), name('broadcast'), ident(id)];
  return { slices: [slice(action, leaf ? [...path, name(leaf)] : path)] };
}

/** One zone slice per sending domain of the batch, plus the bulk marker on each. */
function batchSlices(sends: readonly ResendSend[]): ClassifyOutcome {
  const groups = new Map<string, { resource: Resource; recipients: EmailAddress[] }>();
  for (const send of sends) {
    const group = groups.get(send.domain.ref);
    if (group) group.recipients.push(...send.recipients);
    else groups.set(send.domain.ref, { resource: send.domain, recipients: [...send.recipients] });
  }
  const slices: Slice[] = [];
  for (const { resource, recipients } of groups.values()) {
    const root = domainRoot(resource);
    slices.push(
      slice('W', [...root, name('to-zone'), ident(worstZone(recipients, zoneConfigOf(resource)))]),
      slice('W', [...root, name('recipient-count'), ident('batch')]),
    );
  }
  return { slices };
}

export function classifyResend(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const call = readResendCall(tool, args, resources);
  if ('denied' in call) return call;
  switch (call.tool) {
    // ─── Reads ────────────────────────────────────────────────────────────
    case TOOL.getEmail:
      return { slices: [slice('R', [name('email'), ident(call.id)])] };
    case TOOL.listDomains:
    case TOOL.describeZones:
      return { slices: [slice('R', [name('domains')])] };
    case TOOL.getDomain: {
      const root = domainRoot(call.domain);
      return {
        slices: [slice('R', root), slice('R', [...root, name('dns-record'), ANY])],
      };
    }
    case TOOL.listSegments:
      return { slices: [slice('R', [name('segments')])] };
    case TOOL.getSegment:
      return { slices: [slice('R', segmentRoot(call.segment))] };
    case TOOL.listContacts:
      return {
        slices: [
          call.segment === null
            ? slice('R', [name('contact'), ANY])
            : slice('R', [...segmentRoot(call.segment), name('member'), ANY]),
        ],
      };
    case TOOL.getContact:
      return { slices: [slice('R', [name('contact'), ident(call.contact)])] };
    case TOOL.listBroadcasts:
      return { slices: [slice('R', [name('broadcasts')])] };
    case TOOL.getBroadcast:
      return broadcastSlice('R', call.segment, call.id);

    // ─── Writes — transactional sends ─────────────────────────────────────
    case TOOL.sendEmail: {
      const { domain, recipients } = call.send;
      const zone = worstZone(recipients, zoneConfigOf(domain));
      // The zone slice alone : no named risk matches a single / multi count
      // marker, so emitting one would touch the fallback on every send.
      return { slices: [slice('W', [...domainRoot(domain), name('to-zone'), ident(zone)])] };
    }
    case TOOL.sendBatchEmails:
      return batchSlices(call.sends);

    // ─── Writes — domains ─────────────────────────────────────────────────
    case TOOL.createDomain:
      return { slices: [slice('W', [name('domain')])] };
    case TOOL.updateDomain:
    case TOOL.deleteDomain:
      return { slices: [slice('W', domainRoot(call.domain))] };
    case TOOL.verifyDomain:
      return { slices: [slice('W', [...domainRoot(call.domain), name('dns-record'), ANY])] };

    // ─── Writes — segments and members ────────────────────────────────────
    case TOOL.createSegment:
      return { slices: [slice('W', [name('segment')])] };
    case TOOL.deleteSegment:
      return { slices: [slice('W', segmentRoot(call.segment))] };
    case TOOL.createContact: {
      const slices = [slice('W', [name('contact')])];
      if (call.segment !== null) {
        slices.push(slice('W', [...segmentRoot(call.segment), name('member'), ANY]));
      }
      return { slices };
    }
    case TOOL.updateContact:
    case TOOL.deleteContact:
      return { slices: [slice('W', [name('contact'), ident(call.contact)])] };
    case TOOL.addContactToSegment:
    case TOOL.removeContactFromSegment:
      return {
        slices: [slice('W', [...segmentRoot(call.segment), name('member'), ident(call.contact)])],
      };

    // ─── Writes — broadcasts ──────────────────────────────────────────────
    case TOOL.createBroadcast:
      return { slices: [slice('W', [...segmentRoot(call.segment), name('broadcast')])] };
    case TOOL.updateBroadcast:
      return broadcastSlice('W', call.segment, call.id);
    case TOOL.sendBroadcast:
      return broadcastSlice('W', call.segment, call.id, 'send');
    case TOOL.deleteBroadcast:
      return broadcastSlice('W', call.segment, call.id, 'delete');
    default:
      // The reader refused every other tool: kept for the compiler, which cannot prove the
      // switch exhaustive (the tool names are typed by their suffix only).
      return { denied: `unknown resend tool '${tool}'.` };
  }
}
