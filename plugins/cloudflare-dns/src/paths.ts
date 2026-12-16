/**
 * What the `cloudflare-dns` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks zones of an account. DNS has no test or live mode: the owner labels zones
 * by name or by hand. The root is the account (one API token, which may span several
 * Cloudflare accounts): only the zone list names no zone (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const cloudflareDnsPaths: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [
    { entity: 'account', word: { one: 'account', other: 'accounts' } },
    { entity: 'zone', word: { one: 'zone', other: 'zones' } },
    { entity: 'record', word: { one: 'record', other: 'records' } },
  ],
  grant: ['zone'],
  userLabels: [{ level: 'zone', pattern: { on: 'name', example: '*.dev' }, byHand: true }],
  ruleCanName: ['zone'],
  // Ways to sort the account's zones an owner may start from (SDK 3.6.0).
  presets: [
    {
      id: 'dev-zones-by-name',
      title: 'Development zones by their name; the rest in production',
      why: 'A zone named for development is judged apart from the ones users reach.',
      rules: [
        {
          label: 'dev',
          operator: 'or',
          when: [
            { field: 'name', glob: '*.dev' },
            { field: 'name', glob: 'dev.*' },
          ],
        },
        { label: 'prod', operator: 'or', when: [{ field: 'name', glob: '*' }] },
      ],
    },
  ],
};
