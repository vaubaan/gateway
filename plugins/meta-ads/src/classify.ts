/**
 * Classifier of the `meta-ads` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/meta-ads.md §4, §6 ; docs/spec/gateway-risk-model.md §7.
 * Handbook : docs/handbook/services/meta-ads.md.
 *
 * Pure. The slices are those of `readCall` (`call.ts`), which also refuses a
 * budget or a bid above the ad account's ceiling, or with no ceiling set.
 */

import type { ClassifyOutcome, Resource } from '@vaubaan/plugin-sdk';

import { readCall } from './call.ts';

export function classifyMetaAds(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const call = readCall(tool, args, resources);
  if ('denied' in call) return call;
  return { slices: call.slices };
}
