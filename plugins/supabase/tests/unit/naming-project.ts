/**
 * The reader, request and identifier suites test slices, requests and identifiers, not the argument rule: since SDK 6 a
 * call names its project (`project_ref`, required, never deduced; `sdk6.test.ts` and the "names its
 * project" cases test that). A call of these suites that names none names the one project of its
 * case, as an agent must; a case with none or two is left as written.
 */
import type { ClassifyOutcome, ExecuteContext, Resource } from '@vaubaan/plugin-sdk';

import { readSupabaseCall } from '../../src/call.ts';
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

/** The reader's slices (or its refusal) for a call naming its project as an agent must. */
export function readSlices(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const read = readSupabaseCall(tool, namingProject(args, resources), resources);
  return 'denied' in read ? read : { slices: read.slices };
}

export const supabasePlugin: typeof supabasePluginOf = {
  ...supabasePluginOf,
  parts: (tool, args, resources) =>
    supabasePluginOf.parts(tool, namingProject(args, resources), resources),
  execute: (ctx: ExecuteContext, tool, args) =>
    supabasePluginOf.execute(ctx, tool, namingProject(args, ctx.resources)),
};
