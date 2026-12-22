/**
 * The resource tree of the `github-projects` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §2).
 *
 * One type, the root: an account is one project of an organization, named by its form
 * (`acme/12`), and every call acts on it (risk model §4.7, single-resource accounts). Items,
 * fields and views are what a call changes inside the project, never resources a person
 * sorts: a card comes and goes with the work.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { PROJECT_TYPE } from './identity.ts';

export const githubProjectsResourceTypes: readonly ResourceType[] = [
  {
    id: PROJECT_TYPE,
    example: 'roadmap-*',
    word: { one: 'project', other: 'projects' },
    narrative:
      "A board of an organization: its items, the values of their fields, its fields and views. Reading lands issue and pull request text written by others in the agent's context. Adding, changing and removing a card are three actions, a removal because it cannot be undone; creating a field or a view is one more, because GitHub offers no API to remove it.",
  },
];
