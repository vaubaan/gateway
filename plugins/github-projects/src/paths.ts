/**
 * What the `github-projects` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks projects; the owner labels them by name or by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const githubProjectsPaths: PathsDeclaration = {
  levels: [
    { entity: 'project', word: { one: 'project', other: 'projects' } },
    { entity: 'item', word: { one: 'item', other: 'items' } },
  ],
  grant: ['project'],
  userLabels: [{ level: 'project', pattern: { on: 'name', example: 'roadmap-*' }, byHand: true }],
  ruleCanName: ['project'],
};
