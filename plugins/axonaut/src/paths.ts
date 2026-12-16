/**
 * What the `axonaut` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks the company file one API key reaches (the level `account`, worded "company
 * file" so it does not read as the root); the owner labels company files by name or by hand.
 * Every call names the company file: nothing reaches the root, the Axonaut account (SDK 5.0,
 * ADR a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const axonautPaths: PathsDeclaration = {
  root: { word: { one: 'axonaut account', other: 'axonaut accounts' } },
  levels: [{ entity: 'account', word: { one: 'company file', other: 'company files' } }],
  grant: ['account'],
  userLabels: [{ level: 'account', pattern: { on: 'name', example: 'acme-*' }, byHand: true }],
  ruleCanName: ['account'],
};
