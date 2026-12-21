/**
 * Classifier of the `posthog` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/posthog.md §6 ; docs/spec/gateway-risk-model.md §7.
 * Handbook : docs/handbook/services/posthog.md.
 *
 * Pure : no IO, no credential, no clock. The slices are those of
 * `readCall` (`call.ts`), the reader `execute` builds its request from.
 *
 *   reads      → posthog.project[<p>].<entity>[<id>|*].R
 *   SQL        → posthog.project[<p>].events.R
 *   analyses   → posthog.project[<p>].(insight|dashboard|annotation)[*].W
 *   flags      → posthog.project[<p>].flag[<id>|*].W
 *   flag delete→ posthog.project[<p>].flag[<id>].delete.W
 */

import type { ClassifyOutcome, Resource } from '@vaubaan/plugin-sdk';

import { readCall } from './call.ts';

export function classifyPosthog(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const call = readCall(tool, args, resources);
  // The 5.x outcome: the reason alone (`unknown` is what `parts` hands the host).
  if ('denied' in call) return { denied: call.denied };
  return { slices: call.slices };
}
