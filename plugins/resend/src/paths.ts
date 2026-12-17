/**
 * What the `resend` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks sending domains and segments, the two resources of an account; the owner
 * labels each by pattern or by hand. Root, the Resend account, holds what names neither:
 * contacts (account-wide at Resend), sent emails, creations and the listings (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const resendPaths: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [
    { entity: 'domain', word: { one: 'domain', other: 'domains' } },
    { entity: 'segment', word: { one: 'segment', other: 'segments' } },
  ],
  grant: ['domain', 'segment'],
  userLabels: [
    { level: 'domain', pattern: { on: 'identifier', example: '*.acme.com' }, byHand: true },
    { level: 'segment', pattern: { on: 'name', example: 'newsletter-*' }, byHand: true },
  ],
  ruleCanName: ['domain', 'segment'],
  // Its grant holds two levels; a rule may read the level (SDK 3.6.0).
  presets: [
    {
      id: 'by-level',
      title: 'Domains apart from segments',
      why: 'Each level carries its own rights.',
      rules: [
        {
          label: 'domains',
          level: 'domain',
          operator: 'or',
          when: [{ field: 'level', glob: 'domain' }],
        },
        {
          label: 'segments',
          level: 'segment',
          operator: 'or',
          when: [{ field: 'level', glob: 'segment' }],
        },
      ],
    },
  ],
};
