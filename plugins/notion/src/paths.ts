/**
 * What the `notion` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks spaces: a teamspace the person joined, or their Private section, hence
 * the level's word. Notion has no environment; the owner labels spaces by name or by hand.
 * The root is the workspace as the person sees it: only the space list and Notion's docs name
 * no space (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const notionPaths: PathsDeclaration = {
  root: { word: { one: 'workspace', other: 'workspaces' } },
  levels: [
    {
      entity: 'space',
      word: { one: 'teamspace or private space', other: 'teamspaces and private spaces' },
    },
    { entity: 'page', word: { one: 'page', other: 'pages' } },
    { entity: 'database', word: { one: 'database', other: 'databases' } },
  ],
  grant: ['space'],
  userLabels: [{ level: 'space', pattern: { on: 'name', example: 'client-*' }, byHand: true }],
  ruleCanName: ['space'],
};
