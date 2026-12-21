/**
 * How the `brevo` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §2.1, §3, §7.5; docs/spec/brevo.md.
 * Handbook : docs/handbook/services/brevo.md.
 *
 * Pure. The call is read once, by `readCall` (`call.ts`), the reading `execute` sends from:
 *
 *   send_email          send-from on the sending domain, send-to on each recipient under it
 *   send_batch_email    the same, plus send-batch on the sending domain (§2.1)
 *   create_campaign     campaign-draft on the list, campaign-from on the sender's domain
 *   send_campaign       campaign-send on the list, campaign-from on `sender_domain`
 *   lists, contacts     read-lists, list-member-write on the list; contact-write on the account
 *   templates           read-templates, template-write on the sending domain
 *   listings, events    their action on the account
 *
 * A recipient no rule sorts is Unsorted and receives nothing: send-from never passes alone.
 */

import {
  correspondentParts,
  declinedOf,
  ROOT_UNKNOWN,
  rootResourceOf,
  type Part,
  type PartsOutcome,
  type Resource,
  type Slice,
} from '@vaubaan/plugin-sdk';

import { readCall } from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import {
  ACCOUNT_TYPE,
  brevoResourceTypes,
  LIST_TYPE,
  RECIPIENT_TYPE,
  SENDING_DOMAIN_TYPE,
} from './resource-types.ts';

export { ACCOUNT_TYPE, LIST_TYPE, RECIPIENT_TYPE, SENDING_DOMAIN_TYPE };

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readEmailEvents: a('read-email-events'),
  readDomains: a('read-domains'),
  listLists: a('list-lists'),
  listCampaigns: a('list-campaigns'),
  listTemplates: a('list-templates'),
  readLists: a('read-lists'),
  readCampaigns: a('read-campaigns'),
  sendFrom: a('send-from'),
  sendTo: a('send-to'),
  campaignFrom: a('campaign-from'),
  sendBatch: a('send-batch'),
  contactWrite: a('contact-write'),
  listMemberWrite: a('list-member-write'),
  campaignDraft: a('campaign-draft'),
  campaignSend: a('campaign-send'),
  readTemplates: a('read-templates'),
  templateWrite: a('template-write'),
} as const;

/** The part one 5.x slice of the reader gives, or `null` when no action names it. */
function partOfSlice(slice: Slice, root: string): Part | 'send' | null {
  const [head, id, sub, , leaf] = slice.path.map((s) =>
    s.kind === 'name' || s.kind === 'ident' ? s.value : '*',
  );
  const onRoot = (action: string): Part => ({ type: ACCOUNT_TYPE, resource: root, action });
  if (slice.path.length === 1) {
    if (slice.action === 'R') {
      if (head === 'domains') return onRoot(ACTION.readDomains);
      if (head === 'lists') return onRoot(ACTION.listLists);
      if (head === 'campaigns') return onRoot(ACTION.listCampaigns);
      if (head === 'templates') return onRoot(ACTION.listTemplates);
    } else if (head === 'contact') return onRoot(ACTION.contactWrite);
    return null;
  }
  if (head === 'email' && slice.action === 'R') return onRoot(ACTION.readEmailEvents);
  if (head === 'list' && id !== undefined) {
    const on = (action: string): Part => ({ type: LIST_TYPE, resource: id, action });
    if (sub === 'member')
      return on(slice.action === 'R' ? ACTION.readLists : ACTION.listMemberWrite);
    if (sub === 'campaign') {
      if (slice.action === 'R') return on(ACTION.readCampaigns);
      if (slice.path.length === 3) return on(ACTION.campaignDraft);
      if (leaf === 'send') return on(ACTION.campaignSend);
    }
    return null;
  }
  if (head === 'domain' && id !== undefined) {
    const on = (action: string): Part => ({ type: SENDING_DOMAIN_TYPE, resource: id, action });
    if (sub === 'template')
      return on(slice.action === 'R' ? ACTION.readTemplates : ACTION.templateWrite);
    if (sub === 'to-zone' && slice.action === 'W') return 'send';
    if (sub === 'recipient-count' && slice.action === 'W') return on(ACTION.sendBatch);
  }
  return null;
}

export function partsOfBrevo(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const call = readCall(tool, args, resources);
  if ('denied' in call) return declinedOf(call);
  const root = rootResourceOf(resources, brevoResourceTypes);
  if (root === undefined) return { declined: ROOT_UNKNOWN };
  const parts: Part[] = [];
  for (const slice of call.slices) {
    const part = partOfSlice(slice, root.ref);
    if (part === null) return { declined: `${tool}: no action of the plugin names this call` };
    if (part === 'send') {
      // An email: the domain it goes out from, and each person it reaches (§7.5).
      const domain = call.sendingDomain!;
      parts.push({ type: SENDING_DOMAIN_TYPE, resource: domain, action: ACTION.sendFrom });
      const people = correspondentParts(
        RECIPIENT_TYPE,
        ACTION.sendTo,
        call.recipients ?? [],
        domain,
      );
      if ('declined' in people) return people;
      parts.push(...people.parts);
    } else parts.push(part);
  }
  if (tool === TOOL.createCampaign || tool === TOOL.sendCampaign) {
    // A campaign answers for its domain too (intent: hold a campaign to the label of its
    // sending domain too); its recipients are the list's, never named by the call.
    parts.push({
      type: SENDING_DOMAIN_TYPE,
      resource: call.sendingDomain!,
      action: ACTION.campaignFrom,
    });
  }
  return { parts: dedupe(parts) };
}

function dedupe(parts: readonly Part[]): Part[] {
  const seen = new Set<string>();
  return parts.filter((p) => {
    const key = `${p.type}\u0000${p.resource}\u0000${p.action}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const R = (...actions: string[]) => actions;

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const brevoToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listDomains]: R(ACTION.readDomains),
  [TOOL.describeZones]: R(ACTION.readDomains),
  [TOOL.sendEmail]: R(ACTION.sendFrom, ACTION.sendTo),
  [TOOL.sendBatchEmail]: R(ACTION.sendFrom, ACTION.sendTo, ACTION.sendBatch),
  [TOOL.getEmailEvents]: R(ACTION.readEmailEvents),
  [TOOL.listLists]: R(ACTION.listLists),
  [TOOL.getListContacts]: R(ACTION.readLists),
  [TOOL.createContact]: R(ACTION.contactWrite, ACTION.listMemberWrite),
  [TOOL.addContactsToList]: R(ACTION.listMemberWrite),
  [TOOL.removeContactsFromList]: R(ACTION.listMemberWrite),
  [TOOL.listCampaigns]: R(ACTION.listCampaigns),
  [TOOL.getCampaign]: R(ACTION.readCampaigns),
  [TOOL.sendCampaign]: R(ACTION.campaignSend, ACTION.campaignFrom),
  [TOOL.createCampaign]: R(ACTION.campaignDraft, ACTION.campaignFrom),
  [TOOL.listTemplates]: R(ACTION.listTemplates),
  [TOOL.getTemplate]: R(ACTION.readTemplates),
  [TOOL.createTemplate]: R(ACTION.templateWrite),
  [TOOL.updateTemplate]: R(ACTION.templateWrite),
};
