/**
 * What the `vercel` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks projects. The classifier still emits Vercel's environment as the
 * `env[<label>]` segment of the slice (`classify.ts`), but no label is declared on it and no
 * gateway qualifies a risk by it: SDK 6 refuses service labels, and the environment is a
 * resource type under the project there (`resource-types.ts`). The catalog's
 * `acceptable_in_envs` stay as the record migration 0083's frozen inputs convert (handbook
 * vercel, "Porting notes"). The owner labels projects their own way, by name or by hand.
 *
 * Root is the team itself (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root): the
 * team list, the project list, the docs search and the domain price reach it; every other call
 * names its project.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

export const vercelPaths: PathsDeclaration = {
  root: { word: { one: 'team', other: 'teams' } },
  levels: [
    { entity: 'project', word: { one: 'project', other: 'projects' } },
    { entity: 'env', word: { one: 'environment', other: 'environments' } },
  ],
  grant: ['project'],
  userLabels: [{ level: 'project', pattern: { on: 'name', example: 'web-*' }, byHand: true }],
  ruleCanName: ['project'],
};
