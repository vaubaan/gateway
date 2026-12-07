/**
 * What the `outlook` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks mailboxes (calendars are not resources); the owner labels them by address
 * or by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const outlookPaths: PathsDeclaration = {
  levels: [
    { entity: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } },
    { entity: 'folder', word: { one: 'folder', other: 'folders' } },
    { entity: 'calendar', word: { one: 'calendar', other: 'calendars' } },
  ],
  grant: ['mailbox'],
  userLabels: [
    { level: 'mailbox', pattern: { on: 'name', example: '*@contoso.com' }, byHand: true },
  ],
  ruleCanName: ['mailbox'],
};
