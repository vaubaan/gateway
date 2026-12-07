/**
 * What the `gmail` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks mailboxes; the owner labels them by address or by hand. The
 * correspondents' level and Gmail's own zones come with the labels' lot 4.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const gmailPaths: PathsDeclaration = {
  levels: [
    { entity: 'account', word: { one: 'account', other: 'accounts' } },
    { entity: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } },
    { entity: 'thread', word: { one: 'thread', other: 'threads' } },
    { entity: 'message', word: { one: 'message', other: 'messages' } },
  ],
  grant: ['mailbox'],
  userLabels: [{ level: 'mailbox', pattern: { on: 'name', example: '*@acme.com' }, byHand: true }],
  ruleCanName: ['mailbox'],
};
