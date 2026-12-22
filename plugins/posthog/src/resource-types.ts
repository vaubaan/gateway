/**
 * The resource tree of the `posthog` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * One account is one personal API key: the root, which no call acts on. The key reaches
 * projects, listed by discovery; every call acts in one project, on its dashboards, insights,
 * flags, experiments, annotations, errors and events. Those live inside the project and are
 * never sorted apart.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, PROJECT_TYPE } from './parts.ts';

export const posthogResourceTypes: readonly ResourceType[] = [
  { id: ACCOUNT_TYPE, word: { one: 'account', other: 'accounts' } },
  {
    id: PROJECT_TYPE,
    example: '*-staging',
    word: { one: 'project', other: 'projects' },
    parent: ACCOUNT_TYPE,
    narrative:
      "One PostHog project: its dashboards and insights, feature flags, experiments, annotations, errors and raw events. Reading aggregates is apart from querying raw events in SQL, which can return users' personal data. A flag change reaches the product's users at once, and deleting a flag also needs the right to change it.",
  },
];
