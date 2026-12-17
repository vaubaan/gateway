/**
 * What the `brevo` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks sending domains and contact lists, the two resources of an account; the
 * owner labels each by pattern or by hand. Root, the Brevo account, holds what names neither:
 * the listings, delivery events and contacts (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const brevoPaths: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [
    { entity: 'domain', word: { one: 'domain', other: 'domains' } },
    { entity: 'list', word: { one: 'list', other: 'lists' } },
  ],
  grant: ['domain', 'list'],
  userLabels: [
    { level: 'domain', pattern: { on: 'identifier', example: '*.acme.com' }, byHand: true },
    { level: 'list', pattern: { on: 'name', example: 'newsletter-*' }, byHand: true },
  ],
  ruleCanName: ['domain', 'list'],
  // Its grant holds two levels; a rule may read the level (SDK 3.6.0).
  presets: [
    {
      id: 'by-level',
      title: 'Domains apart from lists',
      why: 'Each level carries its own rights.',
      rules: [
        {
          label: 'domains',
          level: 'domain',
          operator: 'or',
          when: [{ field: 'level', glob: 'domain' }],
        },
        {
          label: 'lists',
          level: 'list',
          operator: 'or',
          when: [{ field: 'level', glob: 'list' }],
        },
      ],
    },
  ],
};
