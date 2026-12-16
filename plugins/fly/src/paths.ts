/**
 * What the `fly` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks apps of an organization; Fly gives them no environment word, so the owner
 * labels them by name or by hand.
 *
 * Root is the organization itself (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root):
 * the regions, the app list and app creation reach it; every other call names its app.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const flyPaths: PathsDeclaration = {
  root: { word: { one: 'organization', other: 'organizations' } },
  levels: [
    { entity: 'org', word: { one: 'organization', other: 'organizations' } },
    { entity: 'app', word: { one: 'app', other: 'apps' } },
    { entity: 'machine', word: { one: 'machine', other: 'machines' } },
    { entity: 'volume', word: { one: 'volume', other: 'volumes' } },
  ],
  grant: ['app'],
  userLabels: [{ level: 'app', pattern: { on: 'name', example: '*-staging' }, byHand: true }],
  ruleCanName: ['app'],
  // Ways to sort the organization's apps an owner may start from (SDK 3.6.0).
  presets: [
    {
      id: 'staging-by-name',
      title: 'Staging apps by their name; the rest in production',
      why: 'Apps named for staging are judged apart from those serving users.',
      rules: [
        {
          label: 'staging',
          operator: 'or',
          when: [
            { field: 'name', glob: '*-staging' },
            { field: 'name', glob: 'staging-*' },
          ],
        },
        { label: 'prod', operator: 'or', when: [{ field: 'name', glob: '*' }] },
      ],
    },
  ],
};
