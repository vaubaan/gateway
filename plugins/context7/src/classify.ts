/**
 * Classifier of the `context7` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §7 ; docs/spec/vaubaan-gateway.md §10
 *            ("a classification error is a security hole").
 * Handbook : docs/handbook/services/context7.md.
 *
 * Pure : no IO, no credential, no clock. Both tools read : they send the
 * agent's question to Context7 and read documentation back.
 *
 *   context7__resolve-library-id → context7.index[<ref>].library[*].R      (a search of the index)
 *   context7__query-docs         → context7.index[<ref>].library[<id>].R   (one library)
 *
 * `readCall` is the one reader of a call's arguments, used by `classify` and
 * by `execute` : the arguments sent upstream are rebuilt from what it
 * returned, never copied from `args`. The upstream server reads aliases its
 * schema does not declare (`libraryName` for `libraryId` on `query-docs`,
 * `userQuery` for `query`…), so an undeclared argument is refused here and
 * again in `execute` : an alias would carry the library a call reads past
 * the classifier.
 */

import {
  ANY_IDENT,
  identSegment,
  type ClassifyOutcome,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { readCall, resolveIndex } from './call.ts';
import { SERVICE_ID, UPSTREAM_TOOL } from './identity.ts';

export function classifyContext7(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const call = readCall(tool, args);
  if ('denied' in call) return call;
  const index = resolveIndex(resources);
  if ('denied' in index) return index;
  // A search reads every library of the index, whatever `libraryName` says
  // (a product name, free text, never put in a slice). A library id the
  // slice grammar cannot carry (`@` of a version) is classified as any.
  const library =
    call.upstream === UPSTREAM_TOOL.queryDocs ? identSegment(call.arguments.libraryId) : ANY_IDENT;
  return { slices: [readSlice(index.ref, library)] };
}

function readSlice(ref: string, library: SliceSegment): Slice {
  return {
    service: SERVICE_ID,
    path: [
      { kind: 'name', value: 'index' },
      { kind: 'ident', value: ref },
      { kind: 'name', value: 'library' },
      library,
    ],
    action: 'R',
  };
}
