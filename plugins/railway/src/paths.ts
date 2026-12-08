/**
 * What the `railway` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks projects. Railway's environments are named by the owner and are not read
 * on the path, so Railway has no service label and no risk is qualified. The owner labels
 * projects by name or by hand, and a mission holds those labels.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const railwayPaths: PathsDeclaration = {
  levels: [
    { entity: 'project', word: { one: 'project', other: 'projects' } },
    { entity: 'environment', word: { one: 'environment', other: 'environments' } },
    { entity: 'service', word: { one: 'service', other: 'services' } },
    { entity: 'deployment', word: { one: 'deployment', other: 'deployments' } },
  ],
  grant: ['project'],
  userLabels: [{ level: 'project', pattern: { on: 'name', example: '*-staging' }, byHand: true }],
  ruleCanName: ['project'],
};
