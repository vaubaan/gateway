/**
 * What the `onedrive` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks the `drive` level: a whole drive of one Microsoft account or one folder
 * of it, hence its word. The owner labels them by name or by hand. Every call names its drive
 * or folder: nothing reaches the root, the Microsoft account (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const oneDrivePaths: PathsDeclaration = {
  root: { word: { one: 'microsoft account', other: 'microsoft accounts' } },
  levels: [
    { entity: 'drive', word: { one: 'drive or folder', other: 'drives or folders' } },
    { entity: 'folder', word: { one: 'folder', other: 'folders' } },
    { entity: 'file', word: { one: 'file', other: 'files' } },
  ],
  grant: ['drive'],
  userLabels: [{ level: 'drive', pattern: { on: 'name', example: '*@contoso.com' }, byHand: true }],
  ruleCanName: ['drive'],
};
