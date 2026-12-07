/**
 * What the `ssh` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks hosts; the owner labels them by name or by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const sshPaths: PathsDeclaration = {
  levels: [
    { entity: 'host', word: { one: 'host', other: 'hosts' } },
    { entity: 'command', word: { one: 'command', other: 'commands' } },
  ],
  grant: ['host'],
  userLabels: [{ level: 'host', pattern: { on: 'name', example: 'prod-*' }, byHand: true }],
  ruleCanName: ['host'],
};
