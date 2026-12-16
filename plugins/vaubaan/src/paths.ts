/**
 * What the `vaubaan` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission reaches an account, the person's own place on this gateway, which lists no
 * resource: every call sits at root (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root).
 * The gateway has no environment, so the owner labels it by hand only.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const vaubaanPaths: PathsDeclaration = {
  root: { word: { one: 'gateway account', other: 'gateway accounts' } },
  levels: [
    { entity: 'account', word: { one: 'account', other: 'accounts' } },
    { entity: 'mission', word: { one: 'mission', other: 'missions' } },
  ],
  grant: ['account'],
  userLabels: [{ level: 'account', byHand: true }],
  ruleCanName: ['account'],
};
