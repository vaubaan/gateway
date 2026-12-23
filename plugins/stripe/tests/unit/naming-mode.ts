/**
 * The suites written before SDK 6 test slices, requests and identifiers, not the argument
 * rule: since SDK 6 a call names its mode (`account`, required, never deduced; `sdk6.test.ts`
 * and the "names its mode" cases test that). A call of these suites that names none names the
 * one mode of its case, as an agent must; a case with no mode or two is left as written.
 */
import {
  type ClassifyOutcome,
  type ExecuteContext,
  type Resource,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { readStripeSlices } from '../../src/call.ts';
import { stripePlugin as stripePluginOf } from '../../src/index.ts';
import { partsOfStripe as partsOfStripeOf } from '../../src/parts.ts';
import { modeOf, resolveStripeResource } from '../../src/resources.ts';

export function namingMode(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): Record<string, unknown> {
  if (args.account !== undefined) return { ...args };
  const modes = resources.filter((r) => r.service === 'stripe' && (r.type ?? 'mode') === 'mode');
  return modes.length === 1 ? { ...args, account: modes[0]!.ref } : { ...args };
}

export const partsOfStripe: typeof partsOfStripeOf = (tool, args, resources) =>
  partsOfStripeOf(tool, namingMode(args, resources), resources);

/**
 * What `parts` makes of a call, seen through the reader: its refusal (`denied`, with the
 * unknown value it names), or the slices `readStripeSlices` (`call.ts`) reads the call as,
 * from which `parts` takes its actions (`actionsOfSlice`).
 */
export function readerSlices(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome & { readonly unknown?: unknown } {
  const named = namingMode(args, resources);
  const outcome = partsOfStripeOf(tool, named, resources);
  if ('declined' in outcome) {
    return outcome.unknown === undefined
      ? { denied: outcome.declined }
      : { denied: outcome.declined, unknown: outcome.unknown };
  }
  const target = resolveStripeResource(named, resources);
  if ('denied' in target) throw new Error(`parts accepted a call it cannot target: ${tool}`);
  const root: SliceSegment[] = [
    { kind: 'name', value: 'account' },
    { kind: 'ident', value: target.resource.ref },
    { kind: 'name', value: 'mode' },
    { kind: 'ident', value: modeOf(target.resource) ?? '' },
  ];
  return readStripeSlices(tool, named, root);
}

export const stripePlugin: typeof stripePluginOf = {
  ...stripePluginOf,
  execute: (ctx: ExecuteContext, tool, args) =>
    stripePluginOf.execute(ctx, tool, namingMode(args, ctx.resources)),
};
