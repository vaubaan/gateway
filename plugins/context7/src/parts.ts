/**
 * How the `context7` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/context7.md.
 *
 * Pure: no IO, no credential. The arguments are read once, by `readCall` (the reader
 * `execute` sends from). Both tools send the agent's question to Context7 and read
 * documentation back: one part on the library index, one action.
 *
 *   context7__resolve-library-id, context7__query-docs   context7.query-docs
 */

import type { PartsOutcome, Resource } from '@vaubaan/plugin-sdk';

import { readCall } from './classify.ts';
import { INDEX_REF, INDEX_TYPE, SERVICE_ID, TOOL } from './identity.ts';

export { INDEX_TYPE } from './identity.ts';

export const ACTION = { queryDocs: `${SERVICE_ID}.query-docs` } as const;

export function partsOfContext7(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  _resources: readonly Resource[],
): PartsOutcome {
  const call = readCall(tool, args);
  if ('denied' in call) return { declined: call.denied };
  // The account has one index, its ref a constant: never read from the resources given,
  // which may hold others (the gateway checks the mission reaches it).
  return { parts: [{ type: INDEX_TYPE, resource: INDEX_REF, action: ACTION.queryDocs }] };
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const context7ToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.resolveLibraryId]: [ACTION.queryDocs],
  [TOOL.queryDocs]: [ACTION.queryDocs],
};
