/**
 * What the `github-projects` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks projects; the owner labels them by name or by hand. Every call names its
 * project: nothing reaches the root, the organization (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const githubProjectsPaths: PathsDeclaration = {
  root: { word: { one: 'organization', other: 'organizations' } },
  levels: [
    { entity: 'project', word: { one: 'project', other: 'projects' } },
    { entity: 'item', word: { one: 'item', other: 'items' } },
  ],
  grant: ['project'],
  userLabels: [{ level: 'project', pattern: { on: 'name', example: 'roadmap-*' }, byHand: true }],
  ruleCanName: ['project'],
};
