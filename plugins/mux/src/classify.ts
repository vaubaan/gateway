/**
 * Classifier of the `mux` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/mux.md §6 ; docs/spec/gateway-risk-model.md §7.
 * Handbook : docs/handbook/services/mux.md.
 *
 * Pure. The slices are those of `readCall` (`call.ts`), the reader `execute`
 * builds its request from.
 *
 *   reads           → mux.environment[<e>].(asset|upload|live-stream)[<id>|*].R, …metrics.R
 *   import, rename  → mux.environment[<e>].(asset|upload)[<id>|*].W
 *   delete a video  → mux.environment[<e>].asset[<id>].delete.W
 *   playback ids    → mux.environment[<e>].playback[<asset>|*].W (+ .public for a public one)
 *   live streams    → mux.environment[<e>].live-stream[<id>|*].W (.delete for a deletion)
 */

import type { ClassifyOutcome, Resource } from '@vaubaan/plugin-sdk';

import { readCall } from './call.ts';

export function classifyMux(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const call = readCall(tool, args, resources);
  // The 5.x outcome: the reason alone (`unknown` is what `parts` hands the host).
  if ('denied' in call) return { denied: call.denied };
  return { slices: call.slices };
}
