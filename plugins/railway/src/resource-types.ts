/**
 * The resource types of the `railway` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): the account, the root; its projects;
 * and each project's environments under it. An environment is a type of its own because
 * production and staging in one project do not carry the same stakes (risk model §2.3): a
 * deploy, a variable write and a read of the logs land in one environment, each in its own
 * label. Railway names its environments freely, so the rule field `environment` is free text.
 * The default rules put production in Protected and every other environment in Work, and every
 * project in Projects (a label holds one type). All start with no rights.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ENVIRONMENT_FIELD } from './environments.ts';
import { ACCOUNT_TYPE, ENVIRONMENT_TYPE, PROJECT_TYPE } from './identity.ts';

export const railwayResourceTypes: readonly ResourceType[] = [
  {
    id: ACCOUNT_TYPE,
    word: { one: 'account', other: 'accounts' },
    narrative:
      "The account as a whole: who is signed in, the list of projects, the creation of a project and the sessions of Railway's own agent. A workspace token reaches one workspace, an account token every workspace of its account.",
  },
  {
    id: PROJECT_TYPE,
    word: { one: 'project', other: 'projects' },
    parent: ACCOUNT_TYPE,
    defaultRules: [{ label: 'projects', operator: 'or', when: [{ field: 'name', glob: '*' }] }],
    narrative:
      'A Railway project: its services and its environments. Every call on a project names one of its environments, or reads or writes all of them.',
  },
  {
    id: ENVIRONMENT_TYPE,
    example: '*/production',
    word: { one: 'environment', other: 'environments' },
    parent: PROJECT_TYPE,
    refUnderParent: true,
    fields: [{ name: ENVIRONMENT_FIELD, word: 'environment' }],
    defaultRules: [
      {
        label: 'protected',
        operator: 'and',
        when: [{ field: ENVIRONMENT_FIELD, glob: 'production' }],
      },
      { label: 'work', operator: 'or', when: [{ field: 'name', glob: '*' }] },
    ],
    narrative:
      "An environment of a project, production or staging say: its services, their deployments and logs, and its variables. A redeploy, a variable write and a replacement of every variable land here; production serves the project's users.",
  },
];
