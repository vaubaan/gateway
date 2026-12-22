/**
 * The resource tree of the `resend` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the Resend account the key opens (the SDK's `ACCOUNT_ROOT_REF`: Resend names
 * no account). Under it, its sending domains and its segments, which discovery lists; under
 * each sending domain, the recipients of the emails sent from it, which calls name and
 * nothing lists (lot 7's correspondent helper, the ref qualified by the domain). A send is
 * one part on its domain and one per distinct recipient; a broadcast one on its segment and
 * one on the domain it sends from. Contacts, sent emails and broadcasts are no type: nobody
 * sorts them by hand.
 */
import { correspondentType, type ResourceType } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, RECIPIENT_TYPE, SEGMENT_TYPE, SENDING_DOMAIN_TYPE } from './identity.ts';

export const resendResourceTypes: readonly ResourceType[] = [
  {
    id: ACCOUNT_TYPE,
    word: { one: 'account', other: 'accounts' },
    narrative:
      'The account as a whole: the status of a sent email, the lists of domains, segments and broadcasts, the contact base Resend keeps outside any segment, and adding a domain or a segment. Contacts are personal data, and a deleted contact leaves every segment, in the mission or not.',
  },
  {
    id: SENDING_DOMAIN_TYPE,
    example: '*.acme.com',
    word: { one: 'domain', other: 'domains' },
    parent: ACCOUNT_TYPE,
    narrative:
      'The domain an email leaves from: reading it with its DNS records, sending from it, one by one or in batches, sending a broadcast from it, and verifying, changing or removing it. A sent email cannot be recalled; removing the domain stops delivery for every sender on it.',
  },
  correspondentType({
    parent: SENDING_DOMAIN_TYPE,
    id: RECIPIENT_TYPE,
    underParent: true,
    narrative:
      'Who an email sent from the domain goes to, sorted by rules on the address or its domain: the organisation’s own domains, the addresses its owner approved. A recipient no rule matches carries no rights, so an arbitrary address is refused until someone sorts it.',
  }),
  {
    id: SEGMENT_TYPE,
    example: 'newsletter-*',
    word: { one: 'segment', other: 'segments' },
    parent: ACCOUNT_TYPE,
    narrative:
      'A segment and its campaigns: reading its members and its broadcasts, adding and removing members, drafting, sending and deleting broadcasts, deleting the segment. Members are personal data; a broadcast sent mails the whole segment at once, so drafting and sending are kept apart.',
  },
];
