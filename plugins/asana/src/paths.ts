/**
 * What the `asana` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks projects; Asana gives them no word with an effect, so the owner labels
 * them by name or by hand. The root is the Asana account (one user's token, every workspace
 * of that user): only the project list names no project (SDK 5.0, ADR
 * a-plugin-declares-its-resource-tree-from-root).
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const asanaPaths: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [
    { entity: 'project', word: { one: 'project', other: 'projects' } },
    { entity: 'section', word: { one: 'section', other: 'sections' } },
    { entity: 'task', word: { one: 'task', other: 'tasks' } },
  ],
  grant: ['project'],
  userLabels: [{ level: 'project', pattern: { on: 'name', example: 'client-*' }, byHand: true }],
  ruleCanName: ['project'],
};
