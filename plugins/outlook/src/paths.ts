/**
 * What the `outlook` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission picks labels of the mailbox and of the calendars, each one a resource; the owner
 * sorts them by name, address, level, or by hand. Root, the Microsoft account, holds the
 * calendar list and free/busy; every other call names its mailbox or its calendar (SDK 5.0,
 * ADR a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const outlookPaths: PathsDeclaration = {
  root: { word: { one: 'microsoft account', other: 'microsoft accounts' } },
  levels: [
    { entity: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } },
    { entity: 'folder', word: { one: 'folder', other: 'folders' } },
    { entity: 'calendar', word: { one: 'calendar', other: 'calendars' } },
  ],
  // The mailbox and each calendar, sorted by the owner's rules as on Google Calendar
  // (settled 2026-12-13): the `level` field tells them apart.
  grant: ['mailbox', 'calendar'],
  userLabels: [
    { level: 'mailbox', pattern: { on: 'name', example: '*@contoso.com' }, byHand: true },
    { level: 'calendar', pattern: { on: 'name', example: 'Team*' }, byHand: true },
  ],
  ruleCanName: ['mailbox', 'calendar'],
};
