/**
 * What the `github` plugin declares on its paths (SDK 3.2, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-08
 * "GitHub granted by branch").
 *
 * An account is one repository; a mission ticks its branches, which the owner labels by
 * name pattern (`feat/*`) or by hand. A branch's name is unique only inside its
 * repository, so its ref is qualified by it (`acme/web:main`), and a call naming a branch
 * made since the last discovery is still checked: a label held now and later reaches it
 * when its pattern matches the name. GitHub has no environment word with an effect here;
 * its presets keep the default and release branches apart by name.
 *
 * Root is the whole repository (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root):
 * issues, pull requests, releases, tags, runs, secrets and variables, commits by SHA, the
 * branch list and a clone name no branch.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

/** The key of a branch's metadata set by discovery on the repository's default branch. */
export const DEFAULT_BRANCH_MARK = 'default';

export const githubPaths: PathsDeclaration = {
  root: { word: { one: 'whole repository', other: 'whole repositories' } },
  levels: [
    { entity: 'repo', word: { one: 'repository', other: 'repositories' } },
    {
      entity: 'branch',
      word: { one: 'branch', other: 'branches' },
      qualifiedBy: 'repo',
      // A pull request opened names its base beside its head (risk model §7.4): the call is
      // decided on the labels of both branches.
      alsoNamedBy: ['propose-to'],
    },
  ],
  grant: ['branch'],
  userLabels: [{ level: 'branch', pattern: { on: 'name', example: 'feat/*' }, byHand: true }],
  ruleCanName: ['branch'],
  // Ways to sort the repository's branches an owner may start from (SDK 3.6.0).
  presets: [
    {
      id: 'main-and-releases',
      title: 'Production: main and release branches; the rest in development',
      why: 'What ships is judged apart from the branches agents work on.',
      rules: [
        {
          label: 'prod',
          operator: 'or',
          when: [
            { field: 'name', glob: 'main' },
            { field: 'name', glob: 'release/*' },
          ],
        },
        { label: 'dev', operator: 'or', when: [{ field: 'name', glob: '*' }] },
      ],
    },
  ],
};
