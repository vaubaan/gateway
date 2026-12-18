/**
 * The resource tree of the `stripe` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §2.3).
 *
 * One account is one Stripe account (`acct_…`), the root, on which no call acts. A Stripe key
 * is pinned to one mode and the test and live namespaces are disjoint, so each mode the
 * account's keys allow is a resource under it (`acct_123/live`), with its `mode` as a rule
 * field read from the key itself. The default rules put live mode in `live` and test mode in
 * `test`; both start with no rights. Products, customers, invoices and payouts live inside a
 * mode and are never sorted apart.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, MODE_FIELD, MODE_TYPE } from './parts.ts';
import { STRIPE_MODES } from './resources.ts';

export const stripeResourceTypes: readonly ResourceType[] = [
  { id: ACCOUNT_TYPE, word: { one: 'account', other: 'accounts' } },
  {
    id: MODE_TYPE,
    word: { one: 'mode', other: 'modes' },
    parent: ACCOUNT_TYPE,
    fields: [{ name: MODE_FIELD, word: 'mode', values: [...STRIPE_MODES] }],
    defaultRules: [
      { label: 'live', operator: 'or', when: [{ field: MODE_FIELD, glob: 'live' }] },
      { label: 'test', operator: 'or', when: [{ field: MODE_FIELD, glob: 'test' }] },
    ],
    narrative:
      'One mode of the Stripe account, test or live, with its catalog, customers, subscriptions, invoices, refunds, payouts and webhooks. Live mode moves real money; test mode never does. Reading customer details is apart from reading billing, refunds and payouts are each their own action, and creating a webhook endpoint also mints its signing secret.',
  },
];
