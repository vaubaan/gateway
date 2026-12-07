/**
 * What the `upstash-redis` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks databases of an account; the owner labels them by name or by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const upstashRedisPaths: PathsDeclaration = {
  levels: [
    { entity: 'account', word: { one: 'account', other: 'accounts' } },
    { entity: 'database', word: { one: 'database', other: 'databases' } },
    { entity: 'key-space', word: { one: 'key space', other: 'key spaces' } },
  ],
  grant: ['database'],
  userLabels: [{ level: 'database', pattern: { on: 'name', example: '*-prod' }, byHand: true }],
  ruleCanName: ['database'],
};
