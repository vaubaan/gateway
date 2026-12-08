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
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const supabasePaths: PathsDeclaration = {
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
};
