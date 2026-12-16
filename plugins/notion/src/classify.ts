/**
 * Classifier of the `notion` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.3 ; docs/spec/vaubaan-gateway.md
 *            §10 ("a classification error is a security hole").
 * Handbook : docs/handbook/services/notion.md.
 * ADR      : docs/decisions/notion-resource-is-a-teamspace-filtered-not-proven.md.
 *
 * Pure. The call is read once by `readNotionCall` (space resolved against the
 * mission, ids through their grammar, the closed surface) ; this file only
 * places what it read on the data model. Every slice is rooted at
 * `notion.space[<ref>]`, the space the call names, except the two root leaves
 * (`spaces-list.R`, the space list ; `docs.R`, Notion's docs) : the classifier never
 * infers a space from an id, the executor checks it before the call leaves.
 *
 * Conventions :
 *   1. **Flat under the space.** A page, a database and its entries are
 *      direct children of `space`, whatever their depth in Notion.
 *   2. **Verb leaves.** Creating under a page (`subpage`), duplicating,
 *      moving, trashing and restoring are leaves of the page, each matched
 *      by its own risk and none by `page-update` (`page[*].W`).
 *   3. **A move touches both ends** : `page[x].move.W` for each page moved,
 *      in its space, and for the new parent, in its own ; a move to the
 *      workspace (private) touches `space[private].page[*].move.W`.
 *   4. **A data source is its database** : querying it is
 *      `database[db].entry[*].R`, changing its columns `database[db].W`.
 */

import {
  identSegment,
  type ClassifyOutcome,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { readNotionCall, type NotionCall, type Target } from './call.ts';
import { SERVICE_ID } from './identity.ts';

const name = (value: string): SliceSegment => ({ kind: 'name', value });
// Every id passed its grammar in `readNotionCall`, and the grammar is
// slice-safe ; `identSegment` is the safety net (`[*]`).
const ident = (value: string): SliceSegment => identSegment(value);
const ANY: SliceSegment = { kind: 'ident', value: '*' };

function slice(action: 'R' | 'W', path: readonly SliceSegment[]): Slice {
  return { service: SERVICE_ID, path, action };
}

function sliceOf(target: Target): Slice {
  if (target.kind === 'docs') return slice('R', [name('docs')]);
  const root = [name('space'), ident(target.space)];
  switch (target.kind) {
    case 'space':
      return slice('R', root);
    case 'new-page':
      return slice('W', [...root, name('page')]);
    case 'new-database':
      return slice('W', [...root, name('database')]);
    case 'page': {
      const page = target.page === '*' ? ANY : ident(target.page);
      const leaf = target.leaf === undefined ? [] : [name(target.leaf)];
      return slice(target.action, [...root, name('page'), page, ...leaf]);
    }
    case 'comment': {
      const page = [...root, name('page'), ident(target.page), name('comment')];
      if (target.action === 'R') {
        return slice('R', [...page, target.comment === null ? ANY : ident(target.comment)]);
      }
      if (target.comment === null) return slice('W', page);
      return slice('W', [...page, ident(target.comment), ...(target.reply ? [name('reply')] : [])]);
    }
    case 'database':
      return slice(target.action, [...root, name('database'), ident(target.database)]);
    case 'entry': {
      const database = [...root, name('database'), ident(target.database), name('entry')];
      return target.action === 'R' ? slice('R', [...database, ANY]) : slice('W', database);
    }
  }
}

/** The slices of a call that `readNotionCall` accepted. */
export function slicesOf(call: NotionCall): Slice[] {
  // The mission's space list, answered from its own spaces : a root leaf naming no space, so
  // the root decides it (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root).
  if (call.kind === 'list-spaces') return [slice('R', [name('spaces-list')])];
  if (call.targets.length === 0)
    throw new Error(`${SERVICE_ID}: '${call.tool}' has no slice mapping`);
  return call.targets.map(sliceOf);
}

export function classifyNotion(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const read = readNotionCall(tool, args, resources);
  if ('denied' in read) return read;
  return { slices: slicesOf(read.call) };
}
