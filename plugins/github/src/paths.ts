/**
 * What the `github` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * The levels are those of the paths today: a repository, the branches in it. A mission
 * ticks repositories, which the owner labels by name or by hand. GitHub gives no
 * environment word with an effect here: protected and working branches are told apart
 * by two permissions of the catalog. The grant moving to the branch level, and branch
 * protection as a service label, come with the labels' lot 4.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const githubPaths: PathsDeclaration = {
  levels: [
    { entity: 'repo', word: { one: 'repository', other: 'repositories' } },
    { entity: 'branch', word: { one: 'branch', other: 'branches' } },
  ],
  grant: ['repo'],
  userLabels: [{ level: 'repo', pattern: { on: 'identifier', example: 'acme/*' }, byHand: true }],
  ruleCanName: ['repo'],
};
