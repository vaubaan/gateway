/**
 * The resource tree of the `github` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §7.4).
 *
 * An account is one repository, the root; its branches are under it, each known by the
 * repository and its name together (`acme/web:main`). A branch's protection, read from
 * GitHub at discovery, is a rule field. The default rules put the default and release
 * branches, and any protected one, in Protected, and working branches in Work; both start
 * with no rights.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

/** The root: the one repository the account names. */
export const REPOSITORY_TYPE = 'repository';
/** Its branches, known as `owner/repo:branch`. */
export const BRANCH_TYPE = 'branch';

/** The rule field of a branch's protection at GitHub, and its two values. */
export const PROTECTION_FIELD = 'protection';

export const githubResourceTypes: readonly ResourceType[] = [
  {
    id: REPOSITORY_TYPE,
    word: { one: 'whole repository', other: 'whole repositories' },
    narrative:
      'The repository as a whole: issues, pull requests, releases and tags, workflow runs, secrets and variables, the branch list and a clone. Creating a branch is an act on the repository, because the branch does not exist yet; publishing a release and writing a secret are each kept apart, because they reach beyond one branch.',
  },
  {
    id: BRANCH_TYPE,
    example: 'feat/*',
    word: { one: 'branch', other: 'branches' },
    parent: REPOSITORY_TYPE,
    refUnderParent: true,
    fields: [{ name: PROTECTION_FIELD, word: 'protection', values: ['protected', 'unprotected'] }],
    defaultRules: [
      {
        label: 'protected',
        operator: 'or',
        when: [
          { field: 'name', glob: 'main' },
          { field: 'name', glob: 'release/*' },
          { field: PROTECTION_FIELD, glob: 'protected' },
        ],
      },
      {
        label: 'work',
        operator: 'or',
        when: [
          { field: 'name', glob: 'feature-*' },
          { field: 'name', glob: 'feat/*' },
          { field: 'name', glob: 'fix/*' },
        ],
      },
    ],
    narrative:
      'What a branch holds and what runs on it: its files and commits, a merge into it, its protection, and the workflow runs started from it. A write on a protected branch, the default one or one not listed yet is an action of its own, read from what GitHub says of the branch and never from its name. A force push, a deletion and a change to a workflow file are each an action of their own.',
  },
];
