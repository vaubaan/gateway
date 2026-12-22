/**
 * The resource tree of the `google-calendar` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the Google account: it holds the list of the mission's calendars and free/busy.
 * Its calendars are under it, listed by discovery, sorted by a person by name (`Team *`); no
 * default rule guesses which calendar matters. Under each calendar, the attendee an event invites:
 * named by calls, sorted by the user's rules on the address and its domain (decision A).
 */
import { correspondentType, type DefaultRule, type ResourceType } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, ATTENDEE_TYPE, CALENDAR_TYPE } from './identity.ts';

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

export const googleCalendarResourceTypes: readonly ResourceType[] = [
  {
    id: ACCOUNT_TYPE,
    word: { one: 'google account', other: 'google accounts' },
    narrative:
      "Naming the mission's calendars, as Vaubaan found them, and suggesting a meeting time from busy slots: those of the account's primary calendar and of the people named, never the events themselves. No calendar of the mission bounds who is asked about, so free/busy sits on the account.",
  },
  {
    id: CALENDAR_TYPE,
    example: 'team-*',
    word: { one: 'calendar', other: 'calendars' },
    parent: ACCOUNT_TYPE,
    narrative:
      'Reading, creating, changing, deleting events and answering invitations. Deleting an event this account organises cancels it for every guest, so it is an action of its own. Inviting a person is an action on the attendee; letting Google email the guests about a change or a cancellation is one more on the calendar.',
  },
  {
    ...correspondentType({
      underParent: true,
      parent: CALENDAR_TYPE,
      id: ATTENDEE_TYPE,
      narrative:
        'A person or a meeting room an event invites, named by the call by its address. Google emails them the event, its description and attachments included; your rules sort them on the address or its domain (your company, your rooms, a client), and one no rule sorts is Unsorted and cannot be invited.',
    }),
    defaultRules: SELF_RULE,
  },
];
