/**
 * What the `google-calendar` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks calendars; the owner labels them by name or by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const googleCalendarPaths: PathsDeclaration = {
  levels: [
    { entity: 'calendar', word: { one: 'calendar', other: 'calendars' } },
    { entity: 'event', word: { one: 'event', other: 'events' } },
  ],
  grant: ['calendar'],
  userLabels: [{ level: 'calendar', pattern: { on: 'name', example: 'team-*' }, byHand: true }],
  ruleCanName: ['calendar'],
};
