/**
 * What the `axonaut` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks the account, the whole company file one API key reaches; the owner labels
 * accounts by name or by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const axonautPaths: PathsDeclaration = {
  levels: [{ entity: 'account', word: { one: 'account', other: 'accounts' } }],
  grant: ['account'],
  userLabels: [{ level: 'account', pattern: { on: 'name', example: 'acme-*' }, byHand: true }],
  ruleCanName: ['account'],
};
