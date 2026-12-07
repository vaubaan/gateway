/**
 * What the `fly` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks apps of an organization; Fly gives them no environment word, so the owner
 * labels them by name or by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const flyPaths: PathsDeclaration = {
  levels: [
    { entity: 'org', word: { one: 'organization', other: 'organizations' } },
    { entity: 'app', word: { one: 'app', other: 'apps' } },
    { entity: 'machine', word: { one: 'machine', other: 'machines' } },
    { entity: 'volume', word: { one: 'volume', other: 'volumes' } },
  ],
  grant: ['app'],
  userLabels: [{ level: 'app', pattern: { on: 'name', example: '*-staging' }, byHand: true }],
  ruleCanName: ['app'],
};
