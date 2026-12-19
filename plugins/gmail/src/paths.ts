/**
 * What the `gmail` plugin declares on its paths (SDK 3.3, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-08
 * "Gmail's correspondents qualify its permissions").
 *
 * An account is one mailbox and a mission gets it whole: there is nothing to tick and no
 * rule to keep two things apart. The owner labels the correspondents, by address pattern
 * (`*@acme.com`) or by hand (`ceo@partner.com`); a correspondent is never listed, a call
 * names it (a sender, a recipient). In 5.x its labels qualified the permissions; SDK 6
 * refuses a qualifying level, so the correspondent is a resource type sorted by rules and a
 * mission picks its labels (`resource-types.ts`).
 *
 * Nothing reaches the root, the Google account, beside its one mailbox (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root): every group sits at the mailbox, reached
 * through `singleResource` since no slice names it (until SDK 6.0); the root card shows the
 * "nothing reaches" line.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

/** The level of the correspondents, a mission picks their labels. */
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
  // SDK 6 refuses a level that qualifies: the correspondent is a resource type sorted by the
  // user's rules (`resource-types.ts`), never an account label. The mailbox is labelled by hand.
  userLabels: [{ level: 'mailbox', byHand: true }],
  ruleCanName: [],
  // The account holds one resource: the mailbox (SDK 3.6.0).
  singleResource: true,
};
