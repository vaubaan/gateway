/**
 * What the `meta-ads` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks ad accounts; the owner labels them by name or by hand. The root is the
 * business (the Business Manager whose system user token connects): only the ad account list
 * names no ad account (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const metaAdsPaths: PathsDeclaration = {
  root: { word: { one: 'business', other: 'businesses' } },
  levels: [
    { entity: 'account', word: { one: 'ad account', other: 'ad accounts' } },
    { entity: 'campaign', word: { one: 'campaign', other: 'campaigns' } },
    { entity: 'adset', word: { one: 'ad set', other: 'ad sets' } },
    { entity: 'ad', word: { one: 'ad', other: 'ads' } },
  ],
  grant: ['account'],
  userLabels: [{ level: 'account', pattern: { on: 'name', example: 'client-*' }, byHand: true }],
  ruleCanName: ['account'],
};
