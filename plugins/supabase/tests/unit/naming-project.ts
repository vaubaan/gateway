/**
 * The 5.x suites test slices, requests and identifiers, not the argument rule: since SDK 6 a
 * call names its project (`project_ref`, required, never deduced; `sdk6.test.ts` and the "names its
 * project" cases test that). A call of these suites that names none names the one project of its
 * case, as an agent must; a case with none or two is left as written.
 */
import type { ExecuteContext, Resource } from '@vaubaan/plugin-sdk';

import { classifySupabase as classifySupabaseOf } from '../../src/classify.ts';
import { supabasePlugin as supabasePluginOf } from '../../src/index.ts';

export function namingProject(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): Record<string, unknown> {
  if (args.project_ref !== undefined) return { ...args };
  const own = resources.filter(
    (r) => r.service === 'supabase' && (r.type ?? 'project') === 'project',
  );
  return own.length === 1 ? { ...args, project_ref: own[0]!.ref } : { ...args };
}

export const classifySupabase: typeof classifySupabaseOf = (tool, args, resources) =>
  classifySupabaseOf(tool, namingProject(args, resources), resources);

export const supabasePlugin: typeof supabasePluginOf = {
  ...supabasePluginOf,
  classify: (tool, args, resources) =>
    supabasePluginOf.classify(tool, namingProject(args, resources), resources),
  execute: (ctx: ExecuteContext, tool, args) =>
    supabasePluginOf.execute(ctx, tool, namingProject(args, ctx.resources)),
};
