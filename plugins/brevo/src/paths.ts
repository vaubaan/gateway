/**
 * What the `brevo` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks sending domains and contact lists, the two resources of an account; the
 * owner labels each by pattern or by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const brevoPaths: PathsDeclaration = {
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
};
