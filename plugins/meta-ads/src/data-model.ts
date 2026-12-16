/**
 * Data model of the `meta-ads` service.
 *
 * Spec     : docs/spec/meta-ads.md §2 ; docs/spec/gateway-risk-model.md §2.
 * Handbook : docs/handbook/services/meta-ads.md.
 *
 * One plane, `ads`, rooted at `account`, the resource. The verb leaves
 * `pause`, `activate`, `budget` and `bid` end a write so each can carry its
 * own risk ; they are virtual last leaves (an entity name is declared once
 * per plane, and they end paths under three parents). `insights` is
 * synthetic : Meta's reporting over the account.
 */

import type { DataModel } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';

export const metaAdsDataModel: DataModel = {
  service: SERVICE_ID,
  planes: [
    {
      slug: 'ads',
      description: 'A Meta ad account: its campaigns, ad sets, ads and their results.',
      entities: [
        {
          name: 'account',
          parent: null,
          cardinalities: ['one'],
          description:
            'The resource: a Meta ad account, with its currency and the ceilings its owner set.',
        },
        {
          name: 'campaign',
          parent: 'account',
          cardinalities: ['one', 'unbounded'],
          description: 'A campaign: an objective and, possibly, a budget.',
        },
        {
          name: 'adset',
          parent: 'account',
          cardinalities: ['one', 'unbounded'],
          description: 'An ad set: a budget, a bid and an audience.',
        },
        {
          name: 'ad',
          parent: 'account',
          cardinalities: ['one', 'unbounded'],
          description: 'An ad of an ad set.',
        },
        {
          name: 'insights',
          parent: 'account',
          cardinalities: ['one'],
          description:
            "Synthetic: Meta's reporting over the account (spend, impressions, results).",
        },
      ],
    },
    {
      slug: 'business',
      description: 'The business itself, the root : what names no ad account.',
      entities: [
        {
          name: 'ad-accounts-list',
          parent: null,
          cardinalities: ['one'],
          description:
            "The business's ad accounts as the mission sees them : `list_ad_accounts`, answered from the mission's ad accounts and their ceilings.",
        },
      ],
    },
  ],
};
