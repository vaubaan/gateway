/**
 * What the `posthog` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks projects; the owner labels them by name or by hand. Every call names its
 * project: nothing reaches the root, the PostHog account (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const posthogPaths: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [
    { entity: 'project', word: { one: 'project', other: 'projects' } },
    { entity: 'dashboard', word: { one: 'dashboard', other: 'dashboards' } },
    { entity: 'flag', word: { one: 'feature flag', other: 'feature flags' } },
  ],
  grant: ['project'],
  userLabels: [{ level: 'project', pattern: { on: 'name', example: '*-staging' }, byHand: true }],
  ruleCanName: ['project'],
};
