/**
 * What the `stripe` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks modes, the test or live side one key speaks to. `test` and `live` are
 * service labels the discovery gives each mode (`Resource.env`): the words the catalog's
 * qualified risks name (`stripe[live].refund`). The owner's own labels sit on modes too.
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
  serviceLabels: [
    {
      name: 'test',
      level: 'mode',
      readFrom: 'discovery',
      effect: 'Test mode: nothing moves real money, and test data never reaches live.',
    },
    {
      name: 'live',
      level: 'mode',
      readFrom: 'discovery',
      effect: 'Live mode: charges, refunds and payouts move real money.',
    },
  ],
  userLabels: [{ level: 'mode', byHand: true }],
  ruleCanName: ['mode'],
  // A rule may read the mode discovery gives (SDK 3.6.0).
  ruleFields: [
    { name: 'mode', word: 'mode', values: ['test', 'live'], from: { serviceLabelLevel: 'mode' } },
  ],
  presets: [
    {
      id: 'live-and-test',
      title: 'Live mode apart from test mode',
      why: 'Live mode moves real money; test mode does not.',
      rules: [
        { label: 'live', operator: 'or', when: [{ field: 'mode', glob: 'live' }] },
        { label: 'test', operator: 'or', when: [{ field: 'mode', glob: 'test' }] },
      ],
    },
  ],
};
