/**
 * What the `caldav` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks calendars of an account; the owner labels them by name or by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const caldavPaths: PathsDeclaration = {
  levels: [
    { entity: 'account', word: { one: 'account', other: 'accounts' } },
    { entity: 'calendar', word: { one: 'calendar', other: 'calendars' } },
    { entity: 'event', word: { one: 'event', other: 'events' } },
  ],
  grant: ['calendar'],
  userLabels: [{ level: 'calendar', pattern: { on: 'name', example: 'work-*' }, byHand: true }],
  ruleCanName: ['calendar'],
};
