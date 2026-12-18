/**
 * What the `supabase` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks projects; every plane (`db`, `storage`, `auth`, `functions`) starts at
 * the project. SDK 6 refuses service labels: whether a project is a preview branch is the
 * `type` field of the project type, with its default rules (`resource-types.ts`). Every
 * other word, staging or prod, is the owner's, given to projects by name or by hand.
 *
 * Root is the account itself (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root): only
 * `list_projects` reaches it; every other call names its project.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const supabasePaths: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [{ entity: 'project', word: { one: 'project', other: 'projects' } }],
  grant: ['project'],
  userLabels: [{ level: 'project', pattern: { on: 'name', example: '*-staging' }, byHand: true }],
  ruleCanName: ['project'],
};
