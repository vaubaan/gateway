/**
 * What the `supabase` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks projects; every plane (`db`, `storage`, `auth`, `functions`) starts at
 * the project. Supabase has one word of its own with an effect: `preview`, a branch that
 * lives with one pull request, given by the discovery (`branchResource` in `execute.ts`).
 * It qualifies no risk of the catalog (spec §4.4) : a mission holds it, or keeps it apart
 * from production by a rule. Every other word, staging or prod, is the owner's, given to
 * projects by name or by hand.
 *
 * Root is the account itself (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root): only
 * `list_projects` reaches it; every other call names its project.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const supabasePaths: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [{ entity: 'project', word: { one: 'project', other: 'projects' } }],
  grant: ['project'],
  serviceLabels: [
    {
      name: 'preview',
      word: 'preview branch',
      level: 'project',
      readFrom: 'discovery',
      effect: 'A branch of a project that Supabase opens for one pull request and deletes with it.',
    },
  ],
  userLabels: [{ level: 'project', pattern: { on: 'name', example: '*-staging' }, byHand: true }],
  ruleCanName: ['project'],
  // A rule may read whether a project is a preview branch (SDK 3.6.0).
  ruleFields: [
    {
      name: 'type',
      word: 'branch type',
      values: ['main', 'preview'],
      from: { serviceLabelLevel: 'project', otherwise: 'main' },
    },
  ],
  presets: [
    {
      id: 'previews-apart',
      title: 'Preview branches apart from main projects',
      why: 'A preview branch is thrown away; a main project holds the data.',
      rules: [
        { label: 'preview', operator: 'or', when: [{ field: 'type', glob: 'preview' }] },
        { label: 'main', operator: 'or', when: [{ field: 'type', glob: 'main' }] },
      ],
    },
  ],
};
