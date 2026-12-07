/**
 * What the `mux` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks Mux environments. Their names are the owner's (Production, Development…),
 * so they are user labels, not service labels: the environment of a call stays the label
 * the owner puts on the resource.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const muxPaths: PathsDeclaration = {
  levels: [
    { entity: 'environment', word: { one: 'environment', other: 'environments' } },
    { entity: 'asset', word: { one: 'asset', other: 'assets' } },
  ],
  grant: ['environment'],
  userLabels: [{ level: 'environment', pattern: { on: 'name', example: 'prod*' }, byHand: true }],
  ruleCanName: ['environment'],
};
