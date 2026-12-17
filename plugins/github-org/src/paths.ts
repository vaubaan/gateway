/**
 * What the `github-org` plugin declares on its paths (SDK 3.2, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths; risk model §7.2bis).
 *
 * An account is one organization (its top level, `CredentialCheck.top`); a mission ticks
 * its Actions secrets and variables, by name, which the owner labels by name pattern
 * (`DEPLOY_*`) or by hand. A secret and a variable may share a name, so each is known
 * inside its store, `secrets` or `variables` (the `actions` level, as GitHub's addresses
 * `/orgs/{org}/actions/secrets/{name}` read): `secrets:DEPLOY_KEY`, `variables:REGION`.
 * A name made since the last discovery is still checked: a label held now and later
 * reaches it when its pattern matches the name. Which repositories read one is an act on
 * it (`access[...]`), never a label.
 *
 * Root is the organization (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root): the
 * listings of a store name no item. Every other call names its secret or variable.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

/** The identifier of the store of each kind, on the `actions` level and in the item refs. */
export const STORE = { secrets: 'secrets', variables: 'variables' } as const;

export const githubOrgPaths: PathsDeclaration = {
  root: { word: { one: 'organization', other: 'organizations' } },
  levels: [
    { entity: 'actions', word: { one: 'store', other: 'stores' } },
    { entity: 'secret', word: { one: 'secret', other: 'secrets' }, qualifiedBy: 'actions' },
    { entity: 'variable', word: { one: 'variable', other: 'variables' }, qualifiedBy: 'actions' },
  ],
  grant: ['secret', 'variable'],
  userLabels: [
    { level: 'secret', pattern: { on: 'name', example: 'DEPLOY_*' }, byHand: true },
    { level: 'variable', pattern: { on: 'name', example: 'DEPLOY_*' }, byHand: true },
  ],
  ruleCanName: ['secret', 'variable'],
  // Its grant holds two levels; a rule may read the level (SDK 3.6.0).
  presets: [
    {
      id: 'by-level',
      title: 'Secrets apart from variables',
      why: 'Each level carries its own rights.',
      rules: [
        {
          label: 'secrets',
          level: 'secret',
          operator: 'or',
          when: [{ field: 'level', glob: 'secret' }],
        },
        {
          label: 'variables',
          level: 'variable',
          operator: 'or',
          when: [{ field: 'level', glob: 'variable' }],
        },
      ],
    },
  ],
};
