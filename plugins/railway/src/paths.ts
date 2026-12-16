/**
 * What the `railway` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, settled 2026-12-13).
 *
 * A mission picks labels of environments: Railway's projects hold environments with different
 * stakes (production, staging), so the grant is the environment, each one a resource
 * `project:environment` (`environments.ts`), and an owner's rules put production in a label of
 * its own. The environment's name at Railway is the `environment` rule field. Railway has no
 * service label: no risk is qualified.
 *
 * Root is the workspace itself (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root): who
 * is signed in, the project list, project creation and the agent's session reach it; every
 * project call names its environment.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

import { ENVIRONMENT_FIELD } from './environments.ts';

export const railwayPaths: PathsDeclaration = {
  root: { word: { one: 'workspace', other: 'workspaces' } },
  levels: [
    { entity: 'project', word: { one: 'project', other: 'projects' } },
    {
      entity: 'environment',
      word: { one: 'environment', other: 'environments' },
      qualifiedBy: 'project',
    },
    { entity: 'service', word: { one: 'service', other: 'services' } },
    { entity: 'deployment', word: { one: 'deployment', other: 'deployments' } },
  ],
  grant: ['environment'],
  userLabels: [
    { level: 'environment', pattern: { on: 'name', example: '*/production' }, byHand: true },
  ],
  ruleCanName: ['environment'],
  ruleFields: [
    {
      name: ENVIRONMENT_FIELD,
      word: 'environment',
      values: ['production', 'staging'],
      from: { metadata: ENVIRONMENT_FIELD },
    },
  ],
  presets: [
    {
      id: 'production-apart',
      title: 'Production apart; every other environment in development',
      why: 'A deploy to production reaches users; the other environments are where agents work.',
      rules: [
        {
          label: 'prod',
          operator: 'and',
          when: [{ field: ENVIRONMENT_FIELD, glob: 'production' }],
        },
        { label: 'dev', operator: 'or', when: [{ field: 'name', glob: '*' }] },
      ],
    },
  ],
};
