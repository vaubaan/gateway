/**
 * The 5.x suites test slices, requests and identifiers, not the argument rule: since SDK 6 a
 * call names its mode (`account`, required, never deduced; `sdk6.test.ts` and the "names its
 * mode" cases test that). A call of these suites that names none names the one mode of its
 * case, as an agent must; a case with no mode or two is left as written.
 */
import type { ExecuteContext, Resource } from '@vaubaan/plugin-sdk';

import { classifyStripe as classifyStripeOf } from '../../src/classify.ts';
import { stripePlugin as stripePluginOf } from '../../src/index.ts';

export function namingMode(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): Record<string, unknown> {
  if (args.account !== undefined) return { ...args };
  const modes = resources.filter((r) => r.service === 'stripe' && (r.type ?? 'mode') === 'mode');
  return modes.length === 1 ? { ...args, account: modes[0]!.ref } : { ...args };
}

export const classifyStripe: typeof classifyStripeOf = (tool, args, resources) =>
  classifyStripeOf(tool, namingMode(args, resources), resources);

export const stripePlugin: typeof stripePluginOf = {
  ...stripePluginOf,
  classify: (tool, args, resources) =>
    stripePluginOf.classify(tool, namingMode(args, resources), resources),
  execute: (ctx: ExecuteContext, tool, args) =>
    stripePluginOf.execute(ctx, tool, namingMode(args, ctx.resources)),
};
