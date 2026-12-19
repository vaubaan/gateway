/**
 * The resource tree of the `gmail` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; spec gateway-risk-model §7.5).
 *
 * The root is the mailbox, the account itself. Under it, the correspondents: who a mail is
 * from or to, named by calls by their address and never listed, the mailbox's own address
 * included (the SDK's `correspondentType`). The user's rules sort them on their address and
 * their domain; the plugin writes no default rule, so nobody is trusted before the user says
 * so (§2.3).
 */
import { correspondentType, type DefaultRule, type ResourceType } from '@vaubaan/plugin-sdk';

import { CORRESPONDENT_TYPE, MAILBOX_TYPE } from './identity.ts';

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

export const gmailResourceTypes: readonly ResourceType[] = [
  {
    id: MAILBOX_TYPE,
    word: { one: 'mailbox', other: 'mailboxes' },
    narrative:
      'The Gmail mailbox, read over IMAP and sent from over SMTP. Its labels, its drafts and mail read whoever sent it are actions of the mailbox: a thread fetched before its sender is known reads from anyone, and a search not bounded by its senders may return hundreds of threads. A Gmail label the owner marked sensitive is guarded on its own, for reading and for writing.',
  },
  {
    ...correspondentType({
      parent: MAILBOX_TYPE,
      id: CORRESPONDENT_TYPE,
      narrative:
        "Who a mail is from or to, by address, sorted by your rules on the address and its domain; the mailbox's own address goes to the label self by a default rule. Reading from, drafting to and sending to are three actions, because a stranger reaches an agent by writing to it and an agent reaches a stranger by sending, which cannot be called back. A mail to several people is a part per recipient.",
    }),
    defaultRules: SELF_RULE,
  },
];
