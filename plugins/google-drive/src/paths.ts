/**
 * What the `google-drive` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks the `drive` level: a whole drive of one Google account or one folder of
 * it, hence its word. The owner labels them by name or by hand. Every call names its drive or
 * folder: nothing reaches the root, the Google account (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const googleDrivePaths: PathsDeclaration = {
  root: { word: { one: 'google account', other: 'google accounts' } },
  levels: [
    { entity: 'drive', word: { one: 'drive or folder', other: 'drives or folders' } },
    { entity: 'folder', word: { one: 'folder', other: 'folders' } },
    { entity: 'file', word: { one: 'file', other: 'files' } },
  ],
  grant: ['drive'],
  userLabels: [{ level: 'drive', pattern: { on: 'name', example: '*@acme.com' }, byHand: true }],
  ruleCanName: ['drive'],
};
