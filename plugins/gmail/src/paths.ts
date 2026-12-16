/**
 * What the `gmail` plugin declares on its paths (SDK 3.3, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-08
 * "Gmail's correspondents qualify its permissions").
 *
 * An account is one mailbox and a mission gets it whole: there is nothing to tick and no
 * rule to keep two things apart. The owner labels the correspondents, by address pattern
 * (`*@acme.com`) or by hand (`ceo@partner.com`); a correspondent is never listed, a call
 * names it (a sender, a recipient), and its labels qualify the permissions that depend
 * on who the mail is from or to ("Draft to internal and partners").
 *
 * Nothing reaches the root, the Google account, beside its one mailbox (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root): every group sits at the mailbox, reached
 * through `singleResource` since no slice names it (until SDK 6.0); the root card shows the
 * "nothing reaches" line.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

/** The level of the correspondents, whose labels qualify the permissions. */
export const CORRESPONDENT_LEVEL = 'correspondent';

export const gmailPaths: PathsDeclaration = {
  root: { word: { one: 'google account', other: 'google accounts' } },
  levels: [
    { entity: 'account', word: { one: 'account', other: 'accounts' } },
    { entity: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } },
    { entity: CORRESPONDENT_LEVEL, word: { one: 'correspondent', other: 'correspondents' } },
    { entity: 'thread', word: { one: 'thread', other: 'threads' } },
    { entity: 'message', word: { one: 'message', other: 'messages' } },
  ],
  grant: ['mailbox'],
  userLabels: [
    {
      level: CORRESPONDENT_LEVEL,
      pattern: { on: 'identifier', example: '*@acme.com' },
      byHand: true,
      qualifies: true,
    },
  ],
  ruleCanName: [],
  // The account holds one resource: the mailbox (SDK 3.6.0).
  singleResource: true,
};
