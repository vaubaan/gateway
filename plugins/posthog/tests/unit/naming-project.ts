/**
 * The 5.x suites test slices, requests and identifiers, not the argument rule: since SDK 6 a
 * call names its project (`project`, required, never deduced; `sdk6.test.ts` and the "names its
 * project" cases test that). A call of these suites that names none names the one project of its
 * case, as an agent must; a case with none or two is left as written.
 */
import type { ExecuteContext, Resource } from '@vaubaan/plugin-sdk';

import { classifyPosthog as classifyPosthogOf } from '../../src/classify.ts';
import { posthogPlugin as posthogPluginOf } from '../../src/index.ts';

export function namingProject(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): Record<string, unknown> {
  if (args.project !== undefined) return { ...args };
  const own = resources.filter(
    (r) => r.service === 'posthog' && (r.type ?? 'project') === 'project',
  );
  return own.length === 1 ? { ...args, project: own[0]!.ref } : { ...args };
}

export const classifyPosthog: typeof classifyPosthogOf = (tool, args, resources) =>
  classifyPosthogOf(tool, namingProject(args, resources), resources);

export const posthogPlugin: typeof posthogPluginOf = {
  ...posthogPluginOf,
  classify: (tool, args, resources) =>
    posthogPluginOf.classify(tool, namingProject(args, resources), resources),
  execute: (ctx: ExecuteContext, tool, args) =>
    posthogPluginOf.execute(ctx, tool, namingProject(args, ctx.resources)),
};
