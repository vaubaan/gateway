/**
 * What the `stripe` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks modes, the test or live side one key speaks to. Their labels stay the
 * owner's, given by hand, and are not read on the path, so the environment of a call stays
 * the label on the resource; test and live as service labels come with a later lot.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const stripePaths: PathsDeclaration = {
  levels: [
    { entity: 'account', word: { one: 'account', other: 'accounts' } },
    { entity: 'mode', word: { one: 'mode', other: 'modes' } },
    { entity: 'customer', word: { one: 'customer', other: 'customers' } },
  ],
  grant: ['mode'],
  userLabels: [{ level: 'mode', byHand: true }],
  ruleCanName: ['mode'],
};
