/**
 * What the `context7` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks the library index one key queries; Context7 has no environment, so the
 * owner labels it by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const context7Paths: PathsDeclaration = {
  levels: [
    { entity: 'index', word: { one: 'library index', other: 'library indexes' } },
    { entity: 'library', word: { one: 'library', other: 'libraries' } },
  ],
  grant: ['index'],
  userLabels: [{ level: 'index', byHand: true }],
  ruleCanName: ['index'],
};
