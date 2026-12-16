/**
 * What the `vercel` plugin declares on its paths (SDK 3.0, ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * A mission ticks projects. Vercel's own environments are service labels read on the
 * path: the `env[<label>]` segment the classifier emits from the call (`classify.ts`),
 * never the owner's label on the project. A segment that names no single label of the
 * triad (`env[*]`, a list, another word) resolves to no environment, and every
 * environment-qualified risk it touches is refused. The owner labels projects their own
 * way, by name or by hand.
 *
 * Root is the team itself (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root): the
 * team list, the project list, the docs search and the domain price reach it; every other call
 * names its project.
 */
import type { PathServiceLabel, PathsDeclaration } from '@vaubaan/plugin-sdk';

import { VERCEL_ENVS, type VercelEnv } from './classify.ts';

/** What each environment does at Vercel, and the word Vercel shows for it. */
const ENVIRONMENTS: Readonly<Record<VercelEnv, { word?: string; effect: string }>> = {
  prod: {
    word: 'production',
    effect:
      "Serves the project's domains to its visitors; a merge to the production branch deploys there.",
  },
  preview: {
    effect: 'Builds every other branch and pull request on a URL of its own.',
  },
  development: {
    effect: 'Holds the variables `vercel dev` and `vercel env pull` read on a developer machine.',
  },
};

export const vercelPaths: PathsDeclaration = {
  root: { word: { one: 'team', other: 'teams' } },
  levels: [
    { entity: 'project', word: { one: 'project', other: 'projects' } },
    { entity: 'env', word: { one: 'environment', other: 'environments' } },
  ],
  grant: ['project'],
  serviceLabels: VERCEL_ENVS.map((name): PathServiceLabel => ({
    name,
    level: 'env',
    readFrom: 'path',
    ...ENVIRONMENTS[name],
  })),
  userLabels: [{ level: 'project', pattern: { on: 'name', example: 'web-*' }, byHand: true }],
  ruleCanName: ['project', 'env'],
};
