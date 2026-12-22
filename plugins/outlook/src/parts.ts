/**
 * How the `outlook` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/outlook.md.
 *
 * Pure. The call is read once by `readOutlookCall`, the reading `classify` prices with; this
 * file places what it read on the tree: the Microsoft account as the root (the calendar list
 * and free/busy), the mailbox and each calendar under it, the correspondent a mail is from or
 * to under the mailbox, the attendee an event invites under its calendar (decision A).
 *
 * - A search bounded by exactly one `from:` sender reads from that correspondent; any other
 *   search, and a message read by its id (its sender is known only once it is read), is
 *   `read-any-sender` on the mailbox (fail closed on the parent, spec §3.1).
 * - A reply draft quotes the message it answers: it reads it, `read-mailbox` and
 *   `read-any-sender` on the mailbox as `get_message` (the source of a copy is read, risk
 *   model §2.1).
 * - A draft or a send has one part per recipient (to, cc, bcc), the account's own address
 *   included: the user's rules on the address and its domain decide, no zone list.
 * - An event created or changed has one `invite` part per attendee it adds, the account
 *   itself left out (it invites nobody).
 */

import {
  correspondentParts,
  declinedOf,
  ROOT_UNKNOWN,
  rootResourceOf,
  type Part,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readOutlookCall, type OutlookCall } from './call.ts';
import {
  ACCOUNT_TYPE,
  ATTENDEE_TYPE,
  CALENDAR_TOOLS,
  CALENDAR_TYPE,
  CORRESPONDENT_TYPE,
  MAILBOX_TYPE,
  SERVICE_ID,
  TOOL,
} from './identity.ts';
import { outlookResourceTypes } from './resource-types.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  // On the root, the Microsoft account.
  calendarList: a('calendar-list'),
  freeBusyRead: a('free-busy-read'),
  // On the mailbox.
  readMailbox: a('read-mailbox'),
  readAnySender: a('read-any-sender'),
  readDrafts: a('read-drafts'),
  bulkRead: a('bulk-read'),
  draftWrite: a('draft-write'),
  messageOrganize: a('message-organize'),
  folderCreate: a('folder-create'),
  // On a correspondent.
  readFrom: a('read-from'),
  draftTo: a('draft-to'),
  sendTo: a('send-to'),
  // On a calendar.
  eventRead: a('event-read'),
  eventCreate: a('event-create'),
  eventChange: a('event-change'),
  eventDelete: a('event-delete'),
  eventRespond: a('event-respond'),
  notifyGuests: a('notify-guests'),
  // On an attendee.
  invite: a('invite'),
} as const;

type Split = { readonly parts: readonly Part[] } | { readonly declined: string };

/** One part per person under `parent` (the mailbox or the calendar: neither is the root). */
const people = (type: string, action: string, values: readonly string[], parent: string): Split =>
  correspondentParts(type, action, values, parent);

function recipientsOf(call: OutlookCall): string[] {
  const r = call.recipients;
  return r === null ? [] : [...r.to, ...r.cc, ...r.bcc];
}

function mailParts(call: OutlookCall): Split {
  if (call.mailbox === null) return { parts: [] };
  const ref = call.mailbox.ref;
  const on = (action: string): Part => ({ type: MAILBOX_TYPE, resource: ref, action });
  const plus = (head: readonly Part[], split: Split): Split =>
    'declined' in split ? split : { parts: [...head, ...split.parts] };
  switch (call.tool) {
    case TOOL.describeZones:
    case TOOL.listFolders:
      return { parts: [on(ACTION.readMailbox)] };
    case TOOL.searchMessages: {
      const extra = call.readsDrafts ? [on(ACTION.readDrafts)] : [];
      const from = call.query?.from ?? [];
      if (!call.bulk && from.length === 1) {
        return plus(
          [on(ACTION.readMailbox), ...extra],
          people(CORRESPONDENT_TYPE, ACTION.readFrom, from, ref),
        );
      }
      return {
        parts: [on(ACTION.readMailbox), on(ACTION.readAnySender), on(ACTION.bulkRead), ...extra],
      };
    }
    case TOOL.getMessage:
    case TOOL.listAttachments:
    case TOOL.getAttachment:
      return { parts: [on(ACTION.readMailbox), on(ACTION.readAnySender)] };
    case TOOL.listDrafts:
      return { parts: [on(ACTION.readDrafts)] };
    case TOOL.createDraft:
      return plus(
        [on(ACTION.draftWrite)],
        people(CORRESPONDENT_TYPE, ACTION.draftTo, recipientsOf(call), ref),
      );
    case TOOL.createReplyDraft:
      // The source of a copy is read (risk model §2.1): the reply quotes the message it answers,
      // whose sender is known only once it is read, as get_message reads it.
      return plus(
        [on(ACTION.draftWrite), on(ACTION.readMailbox), on(ACTION.readAnySender)],
        people(CORRESPONDENT_TYPE, ACTION.draftTo, recipientsOf(call), ref),
      );
    case TOOL.sendMessage:
    case TOOL.sendDraft:
      return people(CORRESPONDENT_TYPE, ACTION.sendTo, recipientsOf(call), ref);
    case TOOL.moveMessage:
    case TOOL.updateMessage:
      return { parts: [on(ACTION.messageOrganize)] };
    case TOOL.createFolder:
      return { parts: [on(ACTION.folderCreate)] };
    default:
      return { parts: [] };
  }
}

function calendarParts(call: OutlookCall): Split {
  if (call.calendarResource === null) return { parts: [] };
  const ref = call.calendarResource.ref;
  const on = (action: string): Part => ({ type: CALENDAR_TYPE, resource: ref, action });
  // The account itself is no guest: inviting it reaches nobody.
  const self = call.zoning.account_email;
  const guests = call.attendees.filter((address) => address !== self);
  const invite = (head: readonly Part[], tail: readonly Part[] = []): Split => {
    const split = people(ATTENDEE_TYPE, ACTION.invite, guests, ref);
    return 'declined' in split ? split : { parts: [...head, ...split.parts, ...tail] };
  };
  switch (call.tool) {
    case TOOL.listEvents:
    case TOOL.searchEvents:
    case TOOL.getEvent:
      return { parts: [on(ACTION.eventRead)] };
    case TOOL.createEvent:
      return invite([on(ACTION.eventCreate)]);
    case TOOL.updateEvent:
      return invite([on(ACTION.eventChange)], [on(ACTION.notifyGuests)]);
    case TOOL.deleteEvent:
      return { parts: [on(ACTION.eventDelete), on(ACTION.notifyGuests)] };
    case TOOL.respondToEvent:
      return { parts: [on(ACTION.eventRespond)] };
    default:
      return { parts: [] };
  }
}

export function partsOfOutlook(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  // The account's root, listed first by discovery: without it the tree is not the plugin's.
  const root = rootResourceOf(resources, outlookResourceTypes);
  if (root === undefined) return { declined: ROOT_UNKNOWN };
  if (tool === TOOL.listCalendars || tool === TOOL.suggestTime) {
    const read = readOutlookCall(tool, args, resources);
    if ('denied' in read) return declinedOf(read);
    const action = tool === TOOL.listCalendars ? ACTION.calendarList : ACTION.freeBusyRead;
    return { parts: [{ type: ACCOUNT_TYPE, resource: root.ref, action }] };
  }
  const read = readOutlookCall(tool, args, resources);
  if ('denied' in read) return declinedOf(read);
  const split = CALENDAR_TOOLS.has(tool) ? calendarParts(read.call) : mailParts(read.call);
  if ('declined' in split) return split;
  if (split.parts.length === 0) return { declined: `${SERVICE_ID}: '${tool}' has no part` };
  return { parts: split.parts };
}

const MAIL_SEARCH = [
  ACTION.readMailbox,
  ACTION.readFrom,
  ACTION.readAnySender,
  ACTION.bulkRead,
  ACTION.readDrafts,
];
// The sender of a message read by id is unknown before the fetch.
const MESSAGE_READ = [ACTION.readMailbox, ACTION.readAnySender];

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const outlookToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.describeZones]: [ACTION.readMailbox],
  [TOOL.listFolders]: [ACTION.readMailbox],
  [TOOL.searchMessages]: MAIL_SEARCH,
  [TOOL.getMessage]: MESSAGE_READ,
  [TOOL.listAttachments]: MESSAGE_READ,
  [TOOL.getAttachment]: MESSAGE_READ,
  [TOOL.listDrafts]: [ACTION.readDrafts],
  [TOOL.createDraft]: [ACTION.draftWrite, ACTION.draftTo],
  [TOOL.createReplyDraft]: [
    ACTION.draftWrite,
    ACTION.readMailbox,
    ACTION.readAnySender,
    ACTION.draftTo,
  ],
  [TOOL.sendMessage]: [ACTION.sendTo],
  [TOOL.sendDraft]: [ACTION.sendTo],
  [TOOL.moveMessage]: [ACTION.messageOrganize],
  [TOOL.updateMessage]: [ACTION.messageOrganize],
  [TOOL.createFolder]: [ACTION.folderCreate],
  [TOOL.listCalendars]: [ACTION.calendarList],
  [TOOL.suggestTime]: [ACTION.freeBusyRead],
  [TOOL.listEvents]: [ACTION.eventRead],
  [TOOL.searchEvents]: [ACTION.eventRead],
  [TOOL.getEvent]: [ACTION.eventRead],
  [TOOL.createEvent]: [ACTION.eventCreate, ACTION.invite],
  [TOOL.updateEvent]: [ACTION.eventChange, ACTION.invite, ACTION.notifyGuests],
  [TOOL.deleteEvent]: [ACTION.eventDelete, ACTION.notifyGuests],
  [TOOL.respondToEvent]: [ACTION.eventRespond],
};
