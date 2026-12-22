/**
 * The resource tree of the `brevo` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §2.3, §7.5).
 *
 * The account (one API key) is the root: the listings of the mission's items, delivery events
 * and contacts. Under it, the sending domains and the contact lists the mission ticks. Under
 * each sending domain, its recipients: named by the calls, never listed, sorted by rules on
 * their domain or address; the domain's 5.x zone lists become the rules of the labels Internal
 * and Allowlist (migration 0083's frozen inputs). The sending domain's id is `sending-domain`,
 * never `domain`, which is the recipient's rule field.
 */
import { correspondentType, type ResourceType } from '@vaubaan/plugin-sdk';

export const ACCOUNT_TYPE = 'account';
export const SENDING_DOMAIN_TYPE = 'sending-domain';
export const LIST_TYPE = 'list';
export const RECIPIENT_TYPE = 'recipient';

export const brevoResourceTypes: readonly ResourceType[] = [
  {
    id: ACCOUNT_TYPE,
    word: { one: 'account', other: 'accounts' },
    narrative:
      "The Brevo account. Listing the mission's domains, lists, campaigns and templates is answered from what the gateway discovered; delivery events and new contacts are account-wide.",
  },
  {
    id: SENDING_DOMAIN_TYPE,
    example: '*.acme.com',
    word: { one: 'domain', other: 'domains' },
    parent: ACCOUNT_TYPE,
    narrative:
      "A sending domain: every email, batch or campaign goes out under its name. Sending from it is one action, sending a campaign another, a batch a third; its transactional templates are read and written apart. Who may receive is decided by the recipients' labels.",
  },
  {
    id: LIST_TYPE,
    example: 'newsletter-*',
    word: { one: 'list', other: 'lists' },
    parent: ACCOUNT_TYPE,
    narrative:
      'A contact list: reading its contacts and campaigns, changing its membership, drafting a campaign to it and sending one, each its own action. A campaign sent cannot be recalled.',
  },
  correspondentType({
    parent: SENDING_DOMAIN_TYPE,
    underParent: true,
    id: RECIPIENT_TYPE,
    word: { one: 'recipient', other: 'recipients' },
    narrative:
      'A person an email from this domain goes to, named by the call. A recipient no rule sorts is Unsorted and receives nothing; Internal and Allowlist hold the addresses the domain trusted.',
  }),
];
