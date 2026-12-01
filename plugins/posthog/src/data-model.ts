/**
 * Data model of the `posthog` service.
 *
 * Spec     : docs/spec/posthog.md §2 ; docs/spec/gateway-risk-model.md §2.
 * Handbook : docs/handbook/services/posthog.md.
 *
 * One plane, `analytics`, rooted at `project`, the resource the owner labels
 * with an environment. `events` is synthetic : the raw tables a SQL query
 * reads, so the risk of reading them is named apart from the analyses.
 * `delete` is the verb leaf of a flag deletion.
 */

import type { DataModel } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';

export const posthogDataModel: DataModel = {
  service: SERVICE_ID,
  planes: [
    {
      slug: 'analytics',
      description: "A PostHog project: its analyses, its feature flags and its users' events.",
      entities: [
        {
          name: 'project',
          parent: null,
          cardinalities: ['one'],
          description: 'The resource: one PostHog project, labelled prod / staging by its owner.',
          envScopable: true,
        },
        {
          name: 'dashboard',
          parent: 'project',
          cardinalities: ['one', 'unbounded'],
          description: 'A dashboard of the project.',
        },
        {
          name: 'insight',
          parent: 'project',
          cardinalities: ['one', 'unbounded'],
          description: 'A saved analysis of the project and its result.',
        },
        {
          name: 'annotation',
          parent: 'project',
          cardinalities: ['one', 'unbounded'],
          description: "A dated note on the project's charts.",
        },
        {
          name: 'experiment',
          parent: 'project',
          cardinalities: ['one', 'unbounded'],
          description: 'An A/B test of the project.',
        },
        {
          name: 'error-issue',
          parent: 'project',
          cardinalities: ['one', 'unbounded'],
          description: 'A group of exceptions the product reported.',
        },
        {
          name: 'flag',
          parent: 'project',
          cardinalities: ['one', 'unbounded'],
          description: "A feature flag: what the product's users get.",
        },
        {
          name: 'delete',
          parent: 'flag',
          cardinalities: ['one'],
          description: 'Verb leaf: the deletion of a flag, a write with its own risk.',
        },
        {
          name: 'events',
          parent: 'project',
          cardinalities: ['one'],
          description:
            "Synthetic: the project's raw tables (events, persons, sessions) a SQL query reads.",
        },
      ],
    },
  ],
};
