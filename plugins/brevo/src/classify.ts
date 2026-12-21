/**
 * Classifier of the `brevo` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/brevo.md §4, §6 ; docs/spec/gateway-risk-model.md §7.
 * Handbook : docs/handbook/services/brevo.md.
 *
 * Pure. The slices are those of `readCall` (`call.ts`), the reader `execute`
 * builds its request from ; the zone of a send comes from the zone lists of
 * its sender's domain resource (`zones.ts`).
 */

import type { ClassifyOutcome, Resource } from '@vaubaan/plugin-sdk';

import { readCall } from './call.ts';

export function classifyBrevo(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const call = readCall(tool, args, resources);
  if ('denied' in call) return { denied: call.denied };
  return { slices: call.slices };
}
