/**
 * What the `template` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths; SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 *
 * - `root`: the account itself, in the service's word, lowercase; the built-in label "root"
 *   holds the calls naming no workspace, and every macro-action declares `level: root` or a
 *   grant level.
 * - `levels`: the entities of `data-model.ts` a person reads, from the top down, each in
 *   the service's own word, singular and plural.
 * - `grant`: the levels a mission ticks; their word is what the console counts ("3 workspaces").
 * - `serviceLabels`: only words the service really has, with an effect there (Vercel's
 *   production and preview, read on the path; a Supabase preview branch, given by the
 *   discovery). This service has none: no key.
 * - `userLabels`: where the owner labels items their own way, by pattern and/or by hand.
 * - `ruleCanName`: the levels whose labels a "Never in the same mission" rule may name.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const templatePaths: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [
    { entity: 'workspace', word: { one: 'workspace', other: 'workspaces' } },
    { entity: 'widget', word: { one: 'widget', other: 'widgets' } },
  ],
  grant: ['workspace'],
  userLabels: [{ level: 'workspace', pattern: { on: 'name', example: 'prod-*' }, byHand: true }],
  ruleCanName: ['workspace'],
};
