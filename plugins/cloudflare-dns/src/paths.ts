/**
 * What the `cloudflare-dns` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks zones of an account. DNS has no test or live mode: the owner labels zones
 * by name or by hand.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const cloudflareDnsPaths: PathsDeclaration = {
  levels: [
    { entity: 'account', word: { one: 'account', other: 'accounts' } },
    { entity: 'zone', word: { one: 'zone', other: 'zones' } },
    { entity: 'record', word: { one: 'record', other: 'records' } },
  ],
  grant: ['zone'],
  userLabels: [{ level: 'zone', pattern: { on: 'name', example: '*.dev' }, byHand: true }],
  ruleCanName: ['zone'],
};
