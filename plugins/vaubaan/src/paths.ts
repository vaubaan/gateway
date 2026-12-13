/**
 * What the `vaubaan` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission reaches an account, the person's own place on this gateway, which lists no
 * resource; the gateway has no environment, so the owner labels it by hand only.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const vaubaanPaths: PathsDeclaration = {
  levels: [
    { entity: 'account', word: { one: 'account', other: 'accounts' } },
    { entity: 'mission', word: { one: 'mission', other: 'missions' } },
  ],
  grant: ['account'],
  userLabels: [{ level: 'account', byHand: true }],
  ruleCanName: ['account'],
  // The account holds one resource: the gateway's own account (SDK 3.6.0).
  singleResource: true,
};
