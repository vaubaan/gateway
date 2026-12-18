/**
 * The resource tree of the `vaubaan` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * One type, the root: the person's own account on this gateway (risk model §4.7,
 * single-resource accounts). It lists nothing, so every action is a root action and the
 * default label holds everything.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE } from './parts.ts';

export const vaubaanResourceTypes: readonly ResourceType[] = [
  {
    id: ACCOUNT_TYPE,
    word: { one: 'gateway account', other: 'gateway accounts' },
    narrative:
      'Your own place on this gateway. An agent reads your accounts, the catalogs and your missions here, and prepares missions for other agents in your name, never beyond what you may do. It never acts on the mission it calls with, and a mission it prepares never carries a Vaubaan account.',
  },
];
