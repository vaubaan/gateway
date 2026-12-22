/**
 * The resource tree of the `vercel` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §2.3).
 *
 * The root is the team, the account itself (or, for a token scoped to one project, the
 * account Vercel files it under); its projects are under it, and each project holds Vercel's
 * three environments, production, preview and development. An environment is a type of its
 * own because production and preview in one project do not carry the same stakes (risk
 * model §2.3): a deploy and an environment variable land in one, each in its own label. The
 * default rules put production in Protected and the other two in Work, and every project in
 * Projects (a label holds one type). All start with no rights.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ENVIRONMENT_TYPE, PROJECT_TYPE, TEAM_TYPE } from './identity.ts';

export const vercelResourceTypes: readonly ResourceType[] = [
  {
    id: TEAM_TYPE,
    word: { one: 'team', other: 'teams' },
    narrative:
      "The team as a whole: its list of projects and teams. Vercel's documentation and the domain registrar answer the same to anyone and read no team data, so they sit here too, apart from the projects.",
  },
  {
    id: PROJECT_TYPE,
    example: 'web-*',
    word: { one: 'project', other: 'projects' },
    parent: TEAM_TYPE,
    defaultRules: [{ label: 'projects', operator: 'or', when: [{ field: 'name', glob: '*' }] }],
    narrative:
      'A project: its deployments and their logs, the names of its environment variables, its domains, its firewall and its build settings. A decrypted read of the variables, a write on every environment at once and a bypass token to a protected deployment are actions of their own.',
  },
  {
    id: ENVIRONMENT_TYPE,
    word: { one: 'environment', other: 'environments' },
    parent: PROJECT_TYPE,
    refUnderParent: true,
    defaultRules: [
      { label: 'protected', operator: 'and', when: [{ field: 'name', glob: 'production' }] },
      { label: 'work', operator: 'or', when: [{ field: 'name', glob: '*' }] },
    ],
    narrative:
      "Production, preview or development of a project: where a deploy lands and where an environment variable is written. Production serves the project's domains to its visitors; preview builds every other branch; development holds what a developer's machine pulls.",
  },
];
