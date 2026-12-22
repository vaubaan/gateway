/**
 * What the `stripe` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks modes, the test or live side one key speaks to. SDK 6 refuses service
 * labels: the mode is the `mode` field of the mode type, with its default rules
 * (`resource-types.ts`); the catalog's qualified risks (`stripe[live].refund`) stay as the
 * record migration 0083's frozen inputs convert. The owner's own labels sit on modes too.
 * Every call names its mode: nothing reaches the root, the Stripe account (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const stripePaths: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [
    { entity: 'account', word: { one: 'account', other: 'accounts' } },
    { entity: 'mode', word: { one: 'mode', other: 'modes' } },
    { entity: 'customer', word: { one: 'customer', other: 'customers' } },
  ],
  grant: ['mode'],
  userLabels: [{ level: 'mode', byHand: true }],
  ruleCanName: ['mode'],
};
