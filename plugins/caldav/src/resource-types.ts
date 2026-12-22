/**
 * The resource tree of the `caldav` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the account, its calendar home on the server, which no call acts on. Its
 * calendars are under it, listed by discovery, sorted by a person by name (`work-*`); no
 * default rule guesses which calendar matters. Under each calendar, the attendee a write
 * concerns: named by calls, sorted by the user's rules on the address and its domain
 * (decision A).
 */
import { correspondentType, type DefaultRule, type ResourceType } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, ATTENDEE_TYPE, CALENDAR_TYPE } from './identity.ts';

/**
 * The account's own addresses go to `self` (P783, spec §7.5: no built-in correspondent): a
 * rule `name is one of <account_addresses>`, every address the server announced, read from the
 * calendar's metadata when the rule is written. Without one the rule is not written.
 */
const SELF_RULE: readonly DefaultRule[] = [
  {
    label: 'self',
    operator: 'and',
    when: [{ field: 'name', from: { metadata: 'account_addresses' } }],
  },
];

export const caldavResourceTypes: readonly ResourceType[] = [
  { id: ACCOUNT_TYPE, word: { one: 'account', other: 'accounts' } },
  {
    id: CALENDAR_TYPE,
    example: 'work-*',
    word: { one: 'calendar', other: 'calendars' },
    parent: ACCOUNT_TYPE,
    narrative:
      'Reading a calendar and its events, writing events for the account alone, and writes that concern other people. A range longer than 31 days is its own action, because a year of agenda shows habits. Deleting is its own action because CalDAV keeps no bin. Each person a write concerns is an attendee of its own, because the server may mail them and a message sent cannot be taken back.',
  },
  {
    ...correspondentType({
      underParent: true,
      parent: CALENDAR_TYPE,
      id: ATTENDEE_TYPE,
      narrative:
        'A person an event write concerns, named by the call by their address: the server may mail them an invitation, an update or a cancellation. Your rules sort them on the address or its domain (your company, approved contacts); a person no rule sorts is Unsorted and no write may concern them.',
    }),
    defaultRules: SELF_RULE,
  },
];
