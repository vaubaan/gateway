/**
 * The resource tree of the `outlook` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the Microsoft account: the calendar list and free/busy act on it. Under it, the
 * mailbox and each calendar. Under the mailbox, the correspondent a mail is from or to; under a
 * calendar, the attendee an event invites: named by calls, sorted by the user's rules on the
 * address and its domain (the SDK's `correspondentType`, decision A).
 */
import { correspondentType, type DefaultRule, type ResourceType } from '@vaubaan/plugin-sdk';

import {
  ACCOUNT_TYPE,
  ATTENDEE_TYPE,
  CALENDAR_TYPE,
  CORRESPONDENT_TYPE,
  MAILBOX_TYPE,
} from './identity.ts';

/**
 * The account's own address goes to `self` (P783, spec §7.5: no built-in correspondent): a
 * rule `name is <account_email>`, the value read from the parent's metadata when the rule is
 * written. Without that value the rule is not written and the address stays Unsorted.
 */
const SELF_RULE: readonly DefaultRule[] = [
  {
    label: 'self',
    operator: 'and',
    when: [{ field: 'name', from: { metadata: 'account_email' } }],
  },
];

export const outlookResourceTypes: readonly ResourceType[] = [
  {
    id: ACCOUNT_TYPE,
    word: { one: 'microsoft account', other: 'microsoft accounts' },
    narrative:
      'The Microsoft 365 or Outlook.com account. Listing its calendars and reading when its people are free are the two actions on it: they say what the account organises without opening any message or event.',
  },
  {
    id: MAILBOX_TYPE,
    example: '*@contoso.com',
    word: { one: 'mailbox', other: 'mailboxes' },
    parent: ACCOUNT_TYPE,
    narrative:
      "The account's mailbox through Microsoft Graph. Reading its folders and drafts, reading mail whoever sent it, drafting, filing messages and creating folders are separate actions; reading from, drafting to and sending to each person are actions on the correspondent. A stranger reaches an agent by writing to it, and a mail sent cannot be called back. Nothing is deleted.",
  },
  {
    id: CALENDAR_TYPE,
    example: 'Team*',
    word: { one: 'calendar', other: 'calendars' },
    parent: ACCOUNT_TYPE,
    narrative:
      'One calendar of the account. Reading events, creating, changing, deleting and answering them are separate actions; inviting a person is an action on the attendee. Exchange mails the attendees of every change or cancellation, which no switch of Graph stops, so each one also notifies them.',
  },
  {
    ...correspondentType({
      underParent: true,
      parent: MAILBOX_TYPE,
      id: CORRESPONDENT_TYPE,
      narrative:
        'A person a mail is from or to, named by the call by their address. Your rules sort them on the address or its domain (your company, your clients); a person no rule sorts is Unsorted and nothing may reach them.',
    }),
    defaultRules: SELF_RULE,
  },
  {
    ...correspondentType({
      underParent: true,
      parent: CALENDAR_TYPE,
      id: ATTENDEE_TYPE,
      narrative:
        'A person an event invites, named by the call by their address. Exchange mails them the event; your rules sort them on the address or its domain, and a person no rule sorts is Unsorted and cannot be invited.',
    }),
    defaultRules: SELF_RULE,
  },
];
