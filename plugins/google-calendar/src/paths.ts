/**
 * What the `google-calendar` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks calendars; the owner labels them by name or by hand. Root, the Google
 * account, holds the calendar list and free/busy (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const googleCalendarPaths: PathsDeclaration = {
  root: { word: { one: 'google account', other: 'google accounts' } },
  levels: [
    { entity: 'calendar', word: { one: 'calendar', other: 'calendars' } },
    { entity: 'event', word: { one: 'event', other: 'events' } },
  ],
  grant: ['calendar'],
  userLabels: [{ level: 'calendar', pattern: { on: 'name', example: 'team-*' }, byHand: true }],
  ruleCanName: ['calendar'],
};
